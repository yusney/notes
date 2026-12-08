import { describe, it, expect, vi, afterEach } from "vitest";
import { createApiClient, NetworkError, REQUEST_TIMEOUT_MS } from "./client";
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
});
