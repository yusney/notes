import { describe, it, expect, vi, afterEach } from "vitest";
import { createApiClient, NetworkError, OFFLINE_CHECK_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from "./client";
import { useConnectivityStore } from "../stores/useConnectivityStore";

const client = createApiClient({ getBaseUrl: () => "http://api.test" });

afterEach(() => {
  vi.useRealTimers();
  useConnectivityStore.setState({ isOffline: false });
});

describe("api client without network", () => {
  it("gives up after the time limit instead of waiting forever", async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    ) as unknown as typeof fetch;

    const pending = client.get("/api/notes");
    const assertion = expect(pending).rejects.toBeInstanceOf(NetworkError);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    await assertion;
  });

  it("reports a failed connection as a NetworkError and marks the app offline", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;

    await expect(client.get("/api/notes")).rejects.toBeInstanceOf(NetworkError);

    expect(useConnectivityStore.getState().isOffline).toBe(true);
  });

  it("marks the app online again when a request gets an answer, even an error", async () => {
    useConnectivityStore.setState({ isOffline: true });
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }) as unknown as typeof fetch;

    await expect(client.get("/api/notes/x")).rejects.toMatchObject({ statusCode: 404 });

    expect(useConnectivityStore.getState().isOffline).toBe(false);
  });

  it("while offline, only one request at a time checks the connection; the rest fail at once", async () => {
    vi.useFakeTimers();
    useConnectivityStore.setState({ isOffline: true });
    global.fetch = vi.fn((_url: string, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    ) as unknown as typeof fetch;

    const check = client.get("/api/tabs");
    const checkAssertion = expect(check).rejects.toBeInstanceOf(NetworkError);
    await expect(client.get("/api/notes")).rejects.toBeInstanceOf(NetworkError);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // The check itself gives up sooner than a normal request.
    await vi.advanceTimersByTimeAsync(OFFLINE_CHECK_TIMEOUT_MS);
    await checkAssertion;
    expect(OFFLINE_CHECK_TIMEOUT_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it("once a check gets an answer, requests go out normally again", async () => {
    useConnectivityStore.setState({ isOffline: true });
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] }) as unknown as typeof fetch;

    await client.get("/api/tabs");
    await Promise.all([client.get("/api/notes"), client.get("/api/tags")]);

    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(useConnectivityStore.getState().isOffline).toBe(false);
  });
});
