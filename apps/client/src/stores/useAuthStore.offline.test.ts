// Starting and staying signed in without network: a request that gets no
// answer is not a rejected session.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import * as clientModule from "../api/client";
import { useAuthStore } from "./useAuthStore";
import { useConnectivityStore } from "./useConnectivityStore";

const USER = { id: "u1", email: "a@b.com", name: "Ana" };

interface Vault {
  token: string | null;
  cache: string | null;
  drafts: string | null;
}

let vault: Vault;
let online: boolean;
let refreshStatus: number;
// While set, requests wait for it: a network that is connected but answers late.
let slowNetwork: Promise<void> | null;

function cacheFor(userId: string) {
  return JSON.stringify({ userId, user: { ...USER, id: userId }, tabs: [], notes: {}, lists: {}, savedAt: "" });
}

beforeEach(() => {
  vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();
  vault = { token: "rt-1", cache: null, drafts: null };
  online = false;
  refreshStatus = 200;
  slowNetwork = null;
  useConnectivityStore.setState({ isOffline: false });
  global.fetch = vi.fn(async (url: string) => {
    if (slowNetwork) await slowNetwork;
    if (!online) throw new TypeError("Failed to fetch");
    if (url.endsWith("/api/auth/refresh")) {
      return refreshStatus === 200
        ? { ok: true, status: 200, json: async () => ({ accessToken: "access-2", refreshToken: "rt-2" }) }
        : { ok: false, status: refreshStatus, json: async () => ({}) };
    }
    if (url.endsWith("/api/user/profile")) {
      return { ok: true, status: 200, json: async () => ({ id: "u1", email: "a@b.com", displayName: "Ana" }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  }) as unknown as typeof fetch;
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    switch (cmd) {
      case "load_token": return vault.token;
      case "save_token": vault.token = (args as { token: string }).token; return undefined;
      case "delete_token": vault.token = null; return undefined;
      case "load_offline_cache": return vault.cache;
      case "save_offline_cache": vault.cache = (args as { cache: string }).cache; return undefined;
      case "delete_offline_cache": vault.cache = null; return undefined;
      case "load_note_drafts": return vault.drafts;
      case "local_clear_drafts": vault.drafts = null; return undefined;
      case "delete_note_drafts": vault.drafts = null; return undefined;
      default: return undefined;
    }
  });
  useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false, isInitialized: false, isLoading: false, error: null });
});

describe("useAuthStore without network", () => {
  it("starting offline keeps the saved session", async () => {
    await useAuthStore.getState().initialize();

    expect(vault.token).toBe("rt-1");
    expect(useAuthStore.getState().isInitialized).toBe(true);
    expect(useConnectivityStore.getState().isOffline).toBe(true);
  });

  it("starting offline with a saved copy enters the app as the saved user", async () => {
    vault.cache = cacheFor("u1");

    await useAuthStore.getState().initialize();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, isInitialized: true, user: { id: "u1" } });
  });

  it("starting offline without a saved copy does not enter, so the app can offer to retry", async () => {
    await useAuthStore.getState().initialize();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("a session the server rejects is still removed", async () => {
    online = true;
    refreshStatus = 401;

    await useAuthStore.getState().initialize();

    expect(vault.token).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("a server error at startup is not a rejection either", async () => {
    online = true;
    refreshStatus = 503;

    await useAuthStore.getState().initialize();

    expect(vault.token).toBe("rt-1");
  });

  it("losing the network while using the app does not sign out or delete drafts", async () => {
    vault.drafts = JSON.stringify({ n1: { title: "t", content: "c", tagNames: [], savedAt: "" } });
    useAuthStore.setState({ user: USER, accessToken: "access-1", isAuthenticated: true, isInitialized: true });

    await useAuthStore.getState().refreshAccessToken();

    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(vault.token).toBe("rt-1");
    expect(vault.drafts).not.toBeNull();
  });

  it("when the network returns, retrying restores the session and fresh access", async () => {
    vault.cache = cacheFor("u1");
    await useAuthStore.getState().initialize();
    online = true;

    await useAuthStore.getState().retryConnection();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, accessToken: "access-2", user: { id: "u1" } });
    expect(vault.token).toBe("rt-2");
  });

  it("when the network returns with no saved copy, retrying signs in", async () => {
    await useAuthStore.getState().initialize();
    online = true;

    await useAuthStore.getState().retryConnection();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, accessToken: "access-2", user: { id: "u1" } });
  });

  it("logout deletes the saved copy", async () => {
    vault.cache = cacheFor("u1");
    useAuthStore.setState({ user: USER, accessToken: "access-1", isAuthenticated: true, isInitialized: true });

    await useAuthStore.getState().logout();

    expect(vault.cache).toBeNull();
  });

  it("logging out during a reconnect retry stays signed out", async () => {
    vault.cache = cacheFor("u1");
    await useAuthStore.getState().initialize();
    online = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const serve = global.fetch;
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/user/profile")) await gate;
      return (serve as (u: string, i?: RequestInit) => Promise<Response>)(url, init);
    }) as unknown as typeof fetch;

    const retry = useAuthStore.getState().retryConnection();
    await vi.waitFor(() => expect(vault.token).toBe("rt-2"));
    await useAuthStore.getState().logout();
    release();
    await retry;

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("a session the server rejects also removes the saved copy", async () => {
    vault.cache = cacheFor("u1");
    online = true;
    refreshStatus = 401;

    await useAuthStore.getState().initialize();

    expect(vault.cache).toBeNull();
  });

  it("an expired session during use removes the saved copy but keeps drafts", async () => {
    vault.cache = cacheFor("u1");
    vault.drafts = JSON.stringify({ n1: { title: "t", content: "c", tagNames: [], savedAt: "" } });
    online = true;
    refreshStatus = 401;
    useAuthStore.setState({ user: USER, accessToken: "access-1", isAuthenticated: true, isInitialized: true });

    await useAuthStore.getState().refreshAccessToken();

    expect(vault.cache).toBeNull();
    expect(vault.drafts).not.toBeNull();
  });

  it.each([407, 408])("a %i answer (proxy, captive portal) is not a rejection", async (status) => {
    online = true;
    refreshStatus = status;

    await useAuthStore.getState().initialize();

    expect(vault.token).toBe("rt-1");
  });

  it("a server error at startup with no saved copy waits for the server instead of asking to sign in", async () => {
    online = true;
    refreshStatus = 503;

    await useAuthStore.getState().initialize();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, isSessionPending: true });
  });

  it("a logout during a token save leaves no token on the device", async () => {
    // Vault commands run in parallel natively: a slow save must not land
    // after the delete that logout sends meanwhile.
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "save_token") {
        await new Promise((r) => setTimeout(r, 30));
        vault.token = (args as { token: string }).token;
        return undefined;
      }
      if (cmd === "delete_token") {
        vault.token = null;
        return undefined;
      }
      if (cmd === "load_token") return vault.token;
      return undefined;
    });
    online = true;
    useAuthStore.setState({ user: USER, accessToken: "access-1", isAuthenticated: true, isInitialized: true });

    const refresh = useAuthStore.getState().refreshAccessToken();
    await vi.waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "save_token")).toBe(true));
    await useAuthStore.getState().logout();
    await refresh;
    await new Promise((r) => setTimeout(r, 50));

    expect(vault.token).toBeNull();
  });

  it("with a saved copy the app opens at once, without waiting for a slow server", async () => {
    vault.cache = cacheFor("u1");
    let answer!: () => void;
    slowNetwork = new Promise((resolve) => { answer = resolve; });
    online = true;

    const starting = useAuthStore.getState().initialize();

    await vi.waitFor(() => expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, isInitialized: true, user: { id: "u1" } }));
    expect(useAuthStore.getState().accessToken).toBeNull();

    // The server answers later: the session is renewed in the background.
    answer();
    await starting;
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, accessToken: "access-2", user: { id: "u1" } });
    expect(vault.token).toBe("rt-2");
  });

  it("opening at once from the copy still signs out when the server later rejects the session", async () => {
    vault.cache = cacheFor("u1");
    let answer!: () => void;
    slowNetwork = new Promise((resolve) => { answer = resolve; });
    online = true;
    refreshStatus = 401;

    const starting = useAuthStore.getState().initialize();
    await vi.waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(true));

    answer();
    await starting;
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, user: null });
    expect(vault.token).toBeNull();
    expect(vault.cache).toBeNull();
  });

  it("without a saved copy, starting still waits for the server", async () => {
    let answer!: () => void;
    slowNetwork = new Promise((resolve) => { answer = resolve; });
    online = true;

    const starting = useAuthStore.getState().initialize();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, isInitialized: false });

    answer();
    await starting;
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, user: { id: "u1" } });
  });
});
