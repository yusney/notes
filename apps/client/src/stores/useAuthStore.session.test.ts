// Session lifecycle regressions: single-use refresh tokens, logout races and
// account switches while a refresh is in flight.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import * as clientModule from "../api/client";
import { useAuthStore } from "./useAuthStore";

type Vault = { stored: string | null; failSave?: boolean };

function setup(
  vault: Vault,
  opts: { refreshDelay?: number; refreshOk?: boolean; profileOk?: boolean; profileStatus?: number } = {},
) {
  const { refreshDelay = 20, refreshOk = true, profileOk = true, profileStatus = 500 } = opts;
  let n = 0;
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/api/auth/refresh")) {
      n += 1;
      const k = n;
      await new Promise((r) => setTimeout(r, refreshDelay));
      return refreshOk
        ? { ok: true, status: 200, json: async () => ({ accessToken: `access-${k + 1}`, refreshToken: `rt-${k + 1}` }) }
        : { ok: false, status: 401, json: async () => ({}) };
    }
    if (url.endsWith("/api/user/profile")) {
      return profileOk
        ? { ok: true, status: 200, json: async () => ({ id: "1", email: "a@b.com", displayName: "A" }) }
        : { ok: false, status: profileStatus, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === "load_token") return vault.stored;
    if (cmd === "save_token") {
      if (vault.failSave) throw new Error("vault write failed");
      vault.stored = (args as { token: string }).token;
    }
    if (cmd === "delete_token") vault.stored = null;
    return undefined;
  });
  return { refreshCalls: () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/auth/refresh")).length };
}

beforeEach(() => {
  vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isInitialized: false, isLoading: false, error: null });
});

describe("useAuthStore session lifecycle", () => {
  it("logout during an in-flight refresh leaves no token on disk and no access token in memory", async () => {
    const vault: Vault = { stored: "rt-1" };
    setup(vault, { refreshDelay: 30 });
    useAuthStore.setState({ user: { id: "1", email: "a@b.com", name: "A" }, accessToken: "access-1", isAuthenticated: true, isInitialized: true });
    await act(async () => {
      const r = useAuthStore.getState().refreshAccessToken();
      await new Promise((res) => setTimeout(res, 5));
      await useAuthStore.getState().logout();
      await r;
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(vault.stored).toBeNull();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("double initialize (StrictMode) uses one refresh and stays signed in", async () => {
    const vault: Vault = { stored: "rt-1" };
    const b = setup(vault);
    await act(async () => {
      await Promise.all([useAuthStore.getState().initialize(), useAuthStore.getState().initialize()]);
    });
    expect(b.refreshCalls()).toBe(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(vault.stored).toBe("rt-2");
  });

  it("stale token on initialize clears it and shows login", async () => {
    const vault: Vault = { stored: "rt-old" };
    setup(vault, { refreshOk: false });
    await act(async () => { await useAuthStore.getState().initialize(); });
    expect(vault.stored).toBeNull();
    expect(useAuthStore.getState().isInitialized).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("profile rejected on initialize clears the stored token", async () => {
    const vault: Vault = { stored: "rt-1" };
    setup(vault, { profileOk: false, profileStatus: 401 });
    await act(async () => { await useAuthStore.getState().initialize(); });
    expect(vault.stored).toBeNull();
    expect(useAuthStore.getState().isInitialized).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("a server error reading the profile keeps the session (it is not a rejection)", async () => {
    const vault: Vault = { stored: "rt-1" };
    setup(vault, { profileOk: false, profileStatus: 500 });
    await act(async () => { await useAuthStore.getState().initialize(); });
    expect(vault.stored).toBe("rt-2");
    expect(useAuthStore.getState().isInitialized).toBe(true);
  });

  it("no stored token: initialize does not call refresh", async () => {
    const vault: Vault = { stored: null };
    const b = setup(vault);
    await act(async () => { await useAuthStore.getState().initialize(); });
    expect(b.refreshCalls()).toBe(0);
    expect(useAuthStore.getState().isInitialized).toBe(true);
  });

  it("runtime config load failure: initialize still finishes without throwing", async () => {
    vi.spyOn(clientModule, "loadRuntimeConfig").mockRejectedValue(new Error("cfg"));
    const vault: Vault = { stored: "rt-1" };
    setup(vault);
    await act(async () => { await useAuthStore.getState().initialize(); });
    expect(useAuthStore.getState().isInitialized).toBe(true);
  });

  it("persist failure during initialize: still signs in with the fresh access token", async () => {
    const vault: Vault = { stored: "rt-1", failSave: true };
    setup(vault);
    let err: unknown = null;
    await act(async () => {
      try {
        await useAuthStore.getState().initialize();
      } catch (e) {
        err = e;
      }
    });
    expect(err).toBeNull();
    expect(useAuthStore.getState().isInitialized).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe("access-2");
  });

  it("persist failure during refreshAccessToken: keeps the session with the fresh access token", async () => {
    const vault: Vault = { stored: "rt-1", failSave: true };
    setup(vault);
    useAuthStore.setState({ user: { id: "1", email: "a@b.com", name: "A" }, accessToken: "access-1", isAuthenticated: true, isInitialized: true });
    let err: unknown = null;
    await act(async () => {
      try {
        await useAuthStore.getState().refreshAccessToken();
      } catch (e) {
        err = e;
      }
    });
    expect(err).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe("access-2");
  });

  it("after a failed refresh, the next refresh starts a fresh request", async () => {
    const vault: Vault = { stored: "rt-1", failSave: true };
    const b = setup(vault);
    useAuthStore.setState({ accessToken: "access-1", isAuthenticated: true, isInitialized: true });
    await act(async () => { await useAuthStore.getState().refreshAccessToken().catch(() => {}); });
    vault.failSave = false;
    await act(async () => { await useAuthStore.getState().refreshAccessToken().catch(() => {}); });
    expect(b.refreshCalls()).toBe(2);
  });

  it("a login as another user during an in-flight refresh keeps the new user's session", async () => {
    const vault: Vault = { stored: "rt-1" };
    setup(vault, { refreshDelay: 30 });
    useAuthStore.setState({ user: { id: "1", email: "a@b.com", name: "A" }, accessToken: "access-1", isAuthenticated: true, isInitialized: true });
    await act(async () => {
      const r = useAuthStore.getState().refreshAccessToken();
      await new Promise((res) => setTimeout(res, 5));
      await useAuthStore.getState().loginWithOAuth("access-B", "rt-B");
      await r;
    });
    expect(useAuthStore.getState().accessToken).toBe("access-B");
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(vault.stored).toBe("rt-B");
  });
});
