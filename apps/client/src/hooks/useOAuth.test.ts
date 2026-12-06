import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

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

const VERIFIER_KEY = "oauth_pkce_verifier";

/** Simulates a login this app started: startOAuth() stores a PKCE verifier. */
function pendingLogin(verifier = "v".repeat(43)) {
  localStorage.setItem(VERIFIER_KEY, verifier);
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
    localStorage.clear();
    pendingLogin();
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
    expect(JSON.parse(exchangeCalls(fetchMock)[0][1].body)).toEqual({ code: "abc", codeVerifier: "v".repeat(43) });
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
    pendingLogin();
    emit(["notes://auth/callback?code=second"]);
    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(2));

    expect(exchangeCalls(fetchMock).map(([, init]) => JSON.parse(init.body).code)).toEqual([
      "first",
      "second",
    ]);
  });

  it("ignores a callback when this app has no login in progress", async () => {
    localStorage.clear();
    const { useOAuthLogin, getCurrent } = await loadHook();
    getCurrent.mockResolvedValue(["notes://auth/callback?code=injected"]);

    const { result } = renderHook(() => useOAuthLogin());
    await waitFor(() => expect(getCurrent).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(exchangeCalls(fetchMock)).toHaveLength(0);
    expect(loginWithOAuth).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });
});

describe("useOAuthLogin desktop loopback", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn(okExchange);
    vi.stubGlobal("fetch", fetchMock);
    loginWithOAuth.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function loadLoopbackHook() {
    const hook = await loadHook();
    const core = await import("@tauri-apps/api/core");
    const event = await import("@tauri-apps/api/event");
    const opener = await import("@tauri-apps/plugin-opener");
    const invoke = vi.mocked(core.invoke);
    const listen = vi.mocked(event.listen);
    const openUrl = vi.mocked(opener.openUrl);
    invoke.mockReset();
    listen.mockReset();
    listen.mockResolvedValue(vi.fn());
    openUrl.mockReset();
    openUrl.mockResolvedValue(undefined);
    return { ...hook, invoke, listen, openUrl };
  }

  it("starts the loopback listener and passes its port to the API", async () => {
    const { useOAuthLogin, invoke, openUrl } = await loadLoopbackHook();
    invoke.mockResolvedValue(49152);

    const { result } = renderHook(() => useOAuthLogin());
    await act(() => result.current.startOAuth("google"));

    expect(invoke).toHaveBeenCalledWith("start_oauth_loopback", {
      successUrl: expect.stringMatching(/\/api\/auth\/oauth\/done$/),
    });
    const opened = new URL(openUrl.mock.calls[0][0]);
    expect(opened.pathname).toBe("/api/auth/oauth/google");
    expect(opened.searchParams.get("redirect_port")).toBe("49152");
  });

  it("sends a PKCE challenge and exchanges the code with its verifier", async () => {
    const { useOAuthLogin, invoke, openUrl, onOpenUrl } = await loadLoopbackHook();
    invoke.mockResolvedValue(49152);
    let emit: (urls: string[]) => void = () => {};
    onOpenUrl.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(vi.fn());
    });

    const { result } = renderHook(() => useOAuthLogin());
    await act(() => result.current.startOAuth("google"));
    const opened = new URL(openUrl.mock.calls[0][0]);
    expect(opened.searchParams.get("code_challenge_method")).toBe("S256");
    const challenge = opened.searchParams.get("code_challenge");

    emit(["notes://auth/callback?code=pkce"]);
    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledTimes(1));

    const { code, codeVerifier } = JSON.parse(exchangeCalls(fetchMock)[0][1].body);
    expect(code).toBe("pkce");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
    const expected = Buffer.from(digest).toString("base64url");
    expect(challenge).toBe(expected);
    // The verifier is single use.
    expect(localStorage.getItem("oauth_pkce_verifier")).toBeNull();
  });

  it("falls back to the deep-link flow when the listener is unavailable (mobile)", async () => {
    const { useOAuthLogin, invoke, openUrl } = await loadLoopbackHook();
    invoke.mockRejectedValue("Loopback OAuth is only used on desktop");

    const { result } = renderHook(() => useOAuthLogin());
    await act(() => result.current.startOAuth("github"));

    const opened = new URL(openUrl.mock.calls[0][0]);
    expect(opened.pathname).toBe("/api/auth/oauth/github");
    expect(opened.searchParams.has("redirect_port")).toBe(false);
    expect(opened.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.current.error).toBeNull();
  });

  it("exchanges a code delivered by the loopback callback event", async () => {
    const { useOAuthLogin, listen } = await loadLoopbackHook();
    let deliver: (event: { payload: string }) => void = () => {};
    listen.mockImplementation((name, handler) => {
      if (name === "oauth-loopback-callback") {
        deliver = handler as unknown as typeof deliver;
      }
      return Promise.resolve(vi.fn());
    });

    pendingLogin();
    renderHook(() => useOAuthLogin());
    await waitFor(() => expect(listen).toHaveBeenCalledWith("oauth-loopback-callback", expect.any(Function)));
    deliver({ payload: "notes://auth/callback?code=loop" });

    await waitFor(() => expect(loginWithOAuth).toHaveBeenCalledWith("a", "r"));
    expect(JSON.parse(exchangeCalls(fetchMock)[0][1].body)).toEqual({ code: "loop", codeVerifier: "v".repeat(43) });
  });
});
