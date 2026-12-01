import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const loginWithOAuth = vi.fn(() => Promise.resolve());

vi.mock("../stores/useAuthStore", () => ({
  useAuthStore: () => ({ loginWithOAuth }),
}));

const EXCHANGE_PATH = "/api/auth/oauth/client/exchange";

function okExchange() {
  return Promise.resolve(
    new Response(JSON.stringify({ accessToken: "a", refreshToken: "r" }), { status: 200 }),
  );
}

function exchangeCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(EXCHANGE_PATH));
}

// The hook keeps module-level state (codes already exchanged), so each test
// imports fresh copies of the hook and the mocked deep-link plugin.
async function loadHook() {
  vi.resetModules();
  const deepLink = await import("@tauri-apps/plugin-deep-link");
  const { useOAuthLogin } = await import("./useOAuth");
  const getCurrent = vi.mocked(deepLink.getCurrent);
  const onOpenUrl = vi.mocked(deepLink.onOpenUrl);
  getCurrent.mockReset();
  getCurrent.mockResolvedValue(null);
  onOpenUrl.mockReset();
  onOpenUrl.mockResolvedValue(vi.fn());
  return { useOAuthLogin, getCurrent, onOpenUrl };
}

describe("useOAuthLogin deep-link callback", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(okExchange);
    vi.stubGlobal("fetch", fetchMock);
    loginWithOAuth.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exchanges a callback code and logs in", async () => {
    const { useOAuthLogin, getCurrent } = await loadHook();
    getCurrent.mockResolvedValue(["notes://auth/callback?code=abc"]);

    renderHook(() => useOAuthLogin());

    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledWith("a", "r"));
    expect(exchangeCalls(fetchMock)).toHaveLength(1);
    expect(JSON.parse(exchangeCalls(fetchMock)[0][1].body)).toEqual({ code: "abc" });
  });

  it("does not re-exchange the same code when the login page mounts again", async () => {
    const { useOAuthLogin, getCurrent } = await loadHook();
    // getCurrent() keeps returning the last deep link for the app's lifetime.
    getCurrent.mockResolvedValue(["notes://auth/callback?code=once"]);

    const first = renderHook(() => useOAuthLogin());
    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(1));
    first.unmount();

    const second = renderHook(() => useOAuthLogin());
    // Let the second mount's getCurrent() promise settle.
    await waitFor(() => expect(getCurrent).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(exchangeCalls(fetchMock)).toHaveLength(1);
    expect(loginWithOAuth).toHaveBeenCalledTimes(1);
    expect(second.result.current.error).toBeNull();
  });

  it("does not exchange twice when getCurrent and the open-url event carry the same link", async () => {
    const { useOAuthLogin, getCurrent, onOpenUrl } = await loadHook();
    const url = "notes://auth/callback?code=dup";
    getCurrent.mockResolvedValue([url]);
    let emit: (urls: string[]) => void = () => {};
    onOpenUrl.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(vi.fn());
    });

    renderHook(() => useOAuthLogin());
    emit([url]);

    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(exchangeCalls(fetchMock)).toHaveLength(1);
  });

  it("still exchanges each new code delivered by the open-url event", async () => {
    const { useOAuthLogin, onOpenUrl } = await loadHook();
    let emit: (urls: string[]) => void = () => {};
    onOpenUrl.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(vi.fn());
    });

    renderHook(() => useOAuthLogin());
    await waitFor(() => expect(onOpenUrl).toHaveBeenCalled());

    emit(["notes://auth/callback?code=first"]);
    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(1));
    emit(["notes://auth/callback?code=second"]);
    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(2));

    expect(exchangeCalls(fetchMock).map(([, init]) => JSON.parse(init.body).code)).toEqual([
      "first",
      "second",
    ]);
  });
});
