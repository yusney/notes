import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAuthStore } from "./useAuthStore";

// Reset store between tests
beforeEach(async () => {
  await act(async () => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isInitialized: true,
      isLoading: false,
      error: null,
    });
  });
});

describe("useAuthStore", () => {
  describe("initial state", () => {
    it("starts unauthenticated with null user and token", () => {
      const { result } = renderHook(() => useAuthStore());
      expect(result.current.user).toBeNull();
      expect(result.current.accessToken).toBeNull();
      expect(result.current.isAuthenticated).toBe(false);
    });
  });

  describe("login", () => {
    it("sets user and token after successful login", async () => {
      const mockTokens = { accessToken: "access-123", refreshToken: "refresh-123" };
      const mockProfile = { id: "1", email: "test@test.com", displayName: "Test" };

      // login returns tokens, then profile fetch returns user
      global.fetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockTokens })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockProfile });

      const { result } = renderHook(() => useAuthStore());

      await act(async () => {
        await result.current.login("test@test.com", "password123", true);
      });

      expect(result.current.user).toEqual({ ...mockProfile, name: "Test" });
      expect(result.current.accessToken).toBe("access-123");
      expect(result.current.isAuthenticated).toBe(true);
    });

    it("sets error message on failed login", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ message: "Invalid credentials" }),
      });

      const { result } = renderHook(() => useAuthStore());

      await act(async () => {
        await result.current.login("bad@test.com", "wrong").catch(() => {});
      });

      expect(result.current.isAuthenticated).toBe(false);
      expect(result.current.error).toBe("Invalid credentials");
    });
  });

  describe("logout", () => {
    it("clears user and token on logout", async () => {
      const { result } = renderHook(() => useAuthStore());

      act(() => {
        useAuthStore.setState({
          user: { id: "1", email: "a@b.com", name: "Test" },
          accessToken: "token-123",
          isAuthenticated: true,
        });
      });

      await act(async () => {
        await result.current.logout();
      });

      expect(result.current.user).toBeNull();
      expect(result.current.accessToken).toBeNull();
      expect(result.current.isAuthenticated).toBe(false);
    });

    it("logout deletes the local note drafts so the next user cannot see them", async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(invoke).mockClear();
      const { result } = renderHook(() => useAuthStore());
      act(() => {
        useAuthStore.setState({
          user: { id: "1", email: "a@b.com", name: "Test" },
          accessToken: "token-123",
          isAuthenticated: true,
        });
      });

      await act(async () => {
        await result.current.logout();
      });

      expect(vi.mocked(invoke)).toHaveBeenCalledWith("delete_note_drafts");
    });

    it("logout_sends_authorization_bearer_header_on_post_logout", async () => {
      // Spec REQ-AUTH-02 (amended): logout must hit POST /api/auth/logout
      // with an Authorization: Bearer <accessToken> header so the backend's
      // [Authorize] filter accepts the request.
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      });
      global.fetch = fetchMock;
      // Mock the tauri load_token to return a stored refresh token so the
      // existing logout branch fires the backend call.
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd === "load_token") return Promise.resolve("stored-refresh-token");
        if (cmd === "delete_token") return Promise.resolve();
        return Promise.resolve();
      });

      const { result } = renderHook(() => useAuthStore());
      act(() => {
        useAuthStore.setState({
          user: { id: "1", email: "a@b.com", name: "Test" },
          accessToken: "access-token-xyz",
          isAuthenticated: true,
        });
      });

      await act(async () => {
        await result.current.logout();
      });

      // Find the logout call — the test may also pick up other fetches
      // via test-setup mocks, so filter for the logout URL.
      const logoutCall = fetchMock.mock.calls.find(
        (call) => {
          const [url, init] = call as [unknown, { method?: string }?];
          return (
            typeof url === "string" &&
            url.endsWith("/api/auth/logout") &&
            init?.method === "POST"
          );
        }
      );
      expect(logoutCall).toBeDefined();

      const [, init] = logoutCall as [string, RequestInit];
      const headers = (init.headers ?? {}) as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer access-token-xyz");
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("logout_uses_post_auth_logout_endpoint_not_delete_session", async () => {
      // Guard against the spec-drift back to the original
      // DELETE /api/auth/session endpoint. The amended spec (per design
      // #2202 correction 6) locks the endpoint to POST /api/auth/logout.
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      });
      global.fetch = fetchMock;
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd === "load_token") return Promise.resolve("stored-refresh-token");
        if (cmd === "delete_token") return Promise.resolve();
        return Promise.resolve();
      });

      const { result } = renderHook(() => useAuthStore());
      act(() => {
        useAuthStore.setState({
          user: { id: "1", email: "a@b.com", name: "Test" },
          accessToken: "tok",
          isAuthenticated: true,
        });
      });

      await act(async () => {
        await result.current.logout();
      });

      const logoutCall = fetchMock.mock.calls.find(
        (call) => {
          const [url] = call as [unknown];
          return typeof url === "string" && url.includes("/api/auth/logout");
        }
      );
      expect(logoutCall).toBeDefined();
      const [, init] = logoutCall as [string, RequestInit];
      expect(init.method).toBe("POST");
      // No call should target the old endpoint shape
      const oldEndpointCall = fetchMock.mock.calls.find(
        (call) => {
          const [url] = call as [unknown];
          return typeof url === "string" && url.includes("/api/auth/session");
        }
      );
      expect(oldEndpointCall).toBeUndefined();
    });
  });

  describe("register", () => {
    it("sets user and token after successful registration", async () => {
      const mockTokens = { accessToken: "access-new", refreshToken: "refresh-new" };
      const mockProfile = { id: "2", email: "new@test.com", displayName: "New User" };

      global.fetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, status: 201, json: async () => mockTokens })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockProfile });

      const { result } = renderHook(() => useAuthStore());

      await act(async () => {
        await result.current.register("New User", "new@test.com", "Password1!");
      });

      expect(result.current.user).toEqual({ ...mockProfile, name: "New User" });
      expect(result.current.isAuthenticated).toBe(true);
    });
  });

  describe("loading state", () => {
    it("sets isLoading true during login and false after", async () => {
      let resolveLogin!: (v: unknown) => void;
      const loginPromise = new Promise((res) => { resolveLogin = res; });

      global.fetch = vi.fn().mockReturnValueOnce(loginPromise);

      const { result } = renderHook(() => useAuthStore());
      const loginCall = act(async () => {
        await result.current.login("a@b.com", "pass").catch(() => {});
      });

      resolveLogin({ ok: false, status: 401, json: async () => ({ message: "err" }) });
      await loginCall;

      expect(result.current.isLoading).toBe(false);
    });
  });

  // ────────────────────────────────────────────────────────────────────────
  // Single-flight refresh: refresh tokens are single-use (rotated on every
  // /api/auth/refresh). Concurrent refreshes must share one request, or the
  // losers present an already-used token, get rejected and log the user out.
  describe("refresh single-flight", () => {
    function setupRotatingBackend() {
      const saved: string[] = [];
      let stored = "rt-1";
      const invokeModPromise = import("@tauri-apps/api/core");
      const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith("/api/auth/refresh")) {
          await new Promise((r) => setTimeout(r, 10));
          const used = fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/auth/refresh")).length > 1;
          return used
            ? { ok: false, status: 401, json: async () => ({}) }
            : { ok: true, status: 200, json: async () => ({ accessToken: "access-2", refreshToken: "rt-2" }) };
        }
        if (url.endsWith("/api/user/profile")) {
          return { ok: true, status: 200, json: async () => ({ id: "1", email: "a@b.com", displayName: "A" }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      return invokeModPromise.then(({ invoke }) => {
        vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
          if (cmd === "load_token") return stored;
          if (cmd === "save_token") {
            stored = (args as { token: string }).token;
            saved.push(stored);
          }
          return undefined;
        });
        const refreshCalls = () =>
          fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/auth/refresh")).length;
        const logoutCalls = () =>
          fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/auth/logout")).length;
        return { saved, refreshCalls, logoutCalls };
      });
    }

    it("concurrent refreshAccessToken calls share one refresh request and keep the session", async () => {
      const backend = await setupRotatingBackend();
      act(() => {
        useAuthStore.setState({
          user: { id: "1", email: "a@b.com", name: "A" },
          accessToken: "access-1",
          isAuthenticated: true,
        });
      });

      await act(async () => {
        await Promise.all([
          useAuthStore.getState().refreshAccessToken(),
          useAuthStore.getState().refreshAccessToken(),
          useAuthStore.getState().refreshAccessToken(),
        ]);
      });

      expect(backend.refreshCalls()).toBe(1);
      expect(backend.logoutCalls()).toBe(0);
      expect(backend.saved).toEqual(["rt-2"]);
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe("access-2");
    });

    it("initialize and a concurrent refreshAccessToken share one refresh request", async () => {
      const clientModule = await import("../api/client");
      const loadSpy = vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();
      const backend = await setupRotatingBackend();
      act(() => {
        useAuthStore.setState({ isInitialized: false });
      });

      await act(async () => {
        await Promise.all([
          useAuthStore.getState().initialize(),
          useAuthStore.getState().refreshAccessToken(),
        ]);
      });

      expect(backend.refreshCalls()).toBe(1);
      expect(backend.logoutCalls()).toBe(0);
      expect(backend.saved).toEqual(["rt-2"]);
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe("access-2");
      loadSpy.mockRestore();
    });

    it("a single refreshAccessToken still rotates and persists the new refresh token", async () => {
      const backend = await setupRotatingBackend();
      act(() => {
        useAuthStore.setState({ accessToken: "access-1", isAuthenticated: true });
      });

      await act(async () => {
        await useAuthStore.getState().refreshAccessToken();
      });

      expect(backend.refreshCalls()).toBe(1);
      expect(backend.saved).toEqual(["rt-2"]);
      expect(useAuthStore.getState().accessToken).toBe("access-2");
    });
  });

  // REQ-PERF-01 — Auth init parallelization
  // initialize() MUST run loadRuntimeConfig and restoreToken concurrently via
  // Promise.all, so the login route can paint before token resolve.
  // NOTE: this block must come BEFORE the "initialize without Tauri runtime"
  // block below — the vi.doMock in those tests corrupts the global invoke
  // mock for any test that comes after.
  // ────────────────────────────────────────────────────────────────────────
  describe("initialize() parallel init (REQ-PERF-01)", () => {
    it("runs loadRuntimeConfig and restoreToken concurrently via Promise.all", async () => {
      const callOrder: string[] = [];

      const configPromise = new Promise<void>((resolve) => {
        setTimeout(() => {
          callOrder.push("config-resolved");
          resolve();
        }, 20);
      });

      const tokenPromise = new Promise<string | null>((resolve) => {
        setTimeout(() => {
          callOrder.push("token-resolved");
          resolve(null);
        }, 20);
      });

      const clientModule = await import("../api/client");
      const loadSpy = vi.spyOn(clientModule, "loadRuntimeConfig").mockImplementation(async () => {
        callOrder.push("config-called");
        await configPromise;
      });
      const invokeMod = await import("@tauri-apps/api/core");
      const invokeSpy = invokeMod.invoke as unknown as ReturnType<typeof vi.fn>;
      invokeSpy.mockImplementationOnce(async (cmd: string) => {
        if (cmd === "load_token") {
          callOrder.push("token-called");
          return tokenPromise;
        }
        return null;
      });

      const { result } = renderHook(() => useAuthStore());
      await act(async () => {
        await result.current.initialize();
      });

      const configIdx = callOrder.indexOf("config-called");
      const tokenIdx = callOrder.indexOf("token-called");
      const configResolvedIdx = callOrder.indexOf("config-resolved");
      const tokenResolvedIdx = callOrder.indexOf("token-resolved");
      expect(configIdx).toBeGreaterThanOrEqual(0);
      expect(tokenIdx).toBeGreaterThanOrEqual(0);
      expect(configIdx).toBeLessThan(configResolvedIdx);
      expect(tokenIdx).toBeLessThan(tokenResolvedIdx);

      expect(result.current.isInitialized).toBe(true);
      expect(result.current.isAuthenticated).toBe(false);

      loadSpy.mockRestore();
    });

    it("sets isInitialized=true when no stored refresh token is present", async () => {
      const clientModule = await import("../api/client");
      vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();

      const invokeMod = await import("@tauri-apps/api/core");
      const invokeSpy = invokeMod.invoke as unknown as ReturnType<typeof vi.fn>;
      invokeSpy.mockImplementationOnce(async (cmd: string) => {
        if (cmd === "load_token") return null;
        return null;
      });

      const { result } = renderHook(() => useAuthStore());
      await act(async () => {
        await result.current.initialize();
      });

      expect(result.current.isInitialized).toBe(true);
      expect(result.current.isAuthenticated).toBe(false);
      expect(result.current.user).toBeNull();
    });

    it("clears stale token and sets isInitialized=true when rawRefresh returns null", async () => {
      const clientModule = await import("../api/client");
      vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();

      const invokeMod = await import("@tauri-apps/api/core");
      const invokeSpy = invokeMod.invoke as unknown as ReturnType<typeof vi.fn>;
      let deleteTokenCalled = false;
      invokeSpy.mockImplementation(async (cmd: string) => {
        if (cmd === "load_token") return "stale-refresh-token";
        if (cmd === "delete_token") { deleteTokenCalled = true; return; }
        return null;
      });

      global.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 401 });

      const { result } = renderHook(() => useAuthStore());
      await act(async () => {
        await result.current.initialize();
      });

      expect(deleteTokenCalled).toBe(true);
      expect(result.current.isInitialized).toBe(true);
      expect(result.current.isAuthenticated).toBe(false);
    });

    it("rotates refresh token when server issues a new one different from the stored token", async () => {
      const clientModule = await import("../api/client");
      vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();

      const invokeMod = await import("@tauri-apps/api/core");
      const invokeSpy = invokeMod.invoke as unknown as ReturnType<typeof vi.fn>;
      let saveTokenCalled = false;
      invokeSpy.mockImplementation(async (cmd: string) => {
        if (cmd === "load_token") return "old-refresh";
        if (cmd === "save_token") { saveTokenCalled = true; return; }
        if (cmd === "delete_token") return;
        return null;
      });

      const newTokens = {
        accessToken: "new-access",
        refreshToken: "new-refresh-rotated",
      };
      const profile = { id: "u1", email: "a@b.com", displayName: "Test" };

      global.fetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => newTokens })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => profile });

      const { result } = renderHook(() => useAuthStore());
      await act(async () => {
        await result.current.initialize();
      });

      expect(saveTokenCalled).toBe(true);
      expect(result.current.accessToken).toBe("new-access");
      expect(result.current.isAuthenticated).toBe(true);
      expect(result.current.user).toMatchObject({ email: "a@b.com" });
    });

    it("does NOT rotate refresh token when server reuses the stored one", async () => {
      const clientModule = await import("../api/client");
      vi.spyOn(clientModule, "loadRuntimeConfig").mockResolvedValue();

      const invokeMod = await import("@tauri-apps/api/core");
      const invokeSpy = invokeMod.invoke as unknown as ReturnType<typeof vi.fn>;
      let saveTokenCalled = false;
      invokeSpy.mockImplementation(async (cmd: string) => {
        if (cmd === "load_token") return "same-refresh";
        if (cmd === "save_token") { saveTokenCalled = true; return; }
        return null;
      });

      const sameTokens = { accessToken: "new-access", refreshToken: "same-refresh" };
      const profile = { id: "u1", email: "a@b.com", displayName: "Test" };
      global.fetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => sameTokens })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => profile });

      const { result } = renderHook(() => useAuthStore());
      await act(async () => {
        await result.current.initialize();
      });

      expect(saveTokenCalled).toBe(false);
      expect(result.current.isAuthenticated).toBe(true);
    });
  });

  describe("clearSession / deleteAccount (S2)", () => {
    const signedIn = {
      user: { id: "1", email: "a@b.com", name: "Test" },
      accessToken: "access-token-xyz",
      isAuthenticated: true,
    };

    async function mockKeychain() {
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(invoke).mockClear();
      vi.mocked(invoke).mockImplementation((cmd: string) => {
        if (cmd === "load_token") return Promise.resolve("stored-refresh-token");
        return Promise.resolve();
      });
      return vi.mocked(invoke);
    }

    function calledUrls(fetchMock: ReturnType<typeof vi.fn>): string[] {
      return fetchMock.mock.calls.map((call) => String(call[0]));
    }

    it("logout still revokes on the backend, deletes the keychain token and resets state", async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
      global.fetch = fetchMock;
      const invoke = await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await act(async () => {
        await useAuthStore.getState().logout();
      });

      expect(calledUrls(fetchMock).some((u) => u.endsWith("/api/auth/logout"))).toBe(true);
      expect(invoke).toHaveBeenCalledWith("delete_token");
      const state = useAuthStore.getState();
      expect(state.user).toBeNull();
      expect(state.accessToken).toBeNull();
      expect(state.isAuthenticated).toBe(false);
      expect(state.isInitialized).toBe(true);
      expect(state.error).toBeNull();
    });

    it("clearSession resets state and deletes the keychain token without calling the backend", async () => {
      const fetchMock = vi.fn();
      global.fetch = fetchMock;
      const invoke = await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await act(async () => {
        await useAuthStore.getState().clearSession();
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledWith("delete_token");
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().user).toBeNull();
      expect(useAuthStore.getState().accessToken).toBeNull();
    });

    it("deleteAccount sends DELETE /api/user with the password and bearer token, then clears the session locally", async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
      global.fetch = fetchMock;
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await act(async () => {
        await useAuthStore.getState().deleteAccount("secret-pass");
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url.endsWith("/api/user")).toBe(true);
      expect(init.method).toBe("DELETE");
      expect(JSON.parse(String(init.body))).toEqual({ password: "secret-pass" });
      const headers = init.headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer access-token-xyz");
      expect(headers["Content-Type"]).toBe("application/json");
      expect(calledUrls(fetchMock).some((u) => u.endsWith("/api/auth/logout"))).toBe(false);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().accessToken).toBeNull();
    });

    it("deleteAccount without a password sends an empty body (OAuth accounts)", async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
      global.fetch = fetchMock;
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await act(async () => {
        await useAuthStore.getState().deleteAccount();
      });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(String(init.body))).toEqual({});
    });

    it("deleteAccount rejects with the API error message and keeps the session on 400", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ errors: ["Invalid password."] }),
      });
      global.fetch = fetchMock;
      const invoke = await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      let caught: unknown;
      await act(async () => {
        try {
          await useAuthStore.getState().deleteAccount("wrong");
        } catch (err) {
          caught = err;
        }
      });

      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe("La contraseña no es correcta.");
      expect(invoke).not.toHaveBeenCalledWith("delete_token");
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe("access-token-xyz");
    });

    it("deleteAccount shows the concurrency conflict error in Spanish", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({
          errors: ["Account deletion conflicted with another change. Try again."],
        }),
      });
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await expect(useAuthStore.getState().deleteAccount("pw")).rejects.toThrow(
        "No se pudo eliminar la cuenta porque cambió al mismo tiempo. Intentá de nuevo.",
      );
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
    });

    it("deleteAccount on 401 refreshes the token and resends DELETE with the new bearer", async () => {
      const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).endsWith("/api/auth/refresh")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ accessToken: "fresh-access-token", refreshToken: "stored-refresh-token" }),
          });
        }
        const auth = (init?.headers as Record<string, string>)?.["Authorization"];
        return Promise.resolve(
          auth === "Bearer fresh-access-token"
            ? { ok: true, status: 204, json: async () => null }
            : { ok: false, status: 401, json: async () => ({}) },
        );
      });
      global.fetch = fetchMock;
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      await act(async () => {
        await useAuthStore.getState().deleteAccount("secret-pass");
      });

      const deleteCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/user"));
      expect(deleteCalls).toHaveLength(2);
      const retryHeaders = (deleteCalls[1][1] as RequestInit).headers as Record<string, string>;
      expect(retryHeaders["Authorization"]).toBe("Bearer fresh-access-token");
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });

    it("deleteAccount on 401 with a failed refresh resolves 'signed-out' with the session cleared and no DELETE retry (S8)", async () => {
      const fetchMock = vi.fn().mockImplementation(() =>
        Promise.resolve({ ok: false, status: 401, json: async () => ({}) }),
      );
      global.fetch = fetchMock;
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      let result: unknown;
      await act(async () => {
        result = await useAuthStore.getState().deleteAccount("secret-pass");
      });

      expect(result).toBe("signed-out");
      const deleteCalls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/user"));
      expect(deleteCalls).toHaveLength(1);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().accessToken).toBeNull();
    });

    it("deleteAccount resolves 'deleted' after a successful DELETE", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
      await mockKeychain();
      act(() => useAuthStore.setState(signedIn));

      let result: unknown;
      await act(async () => {
        result = await useAuthStore.getState().deleteAccount();
      });

      expect(result).toBe("deleted");
    });
  });

  describe("initialize without Tauri runtime", () => {
    it("recovers when restoreToken throws (browser/jsdom dev mode)", async () => {
      // Simulate plain browser dev: invoke() is unavailable and throws.
      vi.doMock("@tauri-apps/api/core", () => ({
        invoke: vi.fn().mockRejectedValue(new Error("__TAURI_INTERNALS__ is not defined")),
      }));
      const { useAuthStore: storeWithoutTauri } = await import("./useAuthStore");

      const { result } = renderHook(() => storeWithoutTauri());

      await act(async () => {
        await result.current.initialize();
      });

      // App must initialize (sets isInitialized=true) instead of staying
      // stuck on the LoadingScreen forever.
      expect(result.current.isInitialized).toBe(true);
      expect(result.current.isAuthenticated).toBe(false);
      expect(result.current.user).toBeNull();
      vi.doUnmock("@tauri-apps/api/core");
    });
  });

  describe("login without Tauri runtime", () => {
    it("succeeds even when persistToken/clearToken throw (browser/jsdom dev mode)", async () => {
      const mockTokens = { accessToken: "access-789", refreshToken: "refresh-789" };
      const mockProfile = { id: "2", email: "browser@test.com", displayName: "Browser User" };

      global.fetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockTokens })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockProfile });

      vi.doMock("@tauri-apps/api/core", () => ({
        invoke: vi.fn().mockRejectedValue(new Error("__TAURI_INTERNALS__ is not defined")),
      }));
      const { useAuthStore: storeWithoutTauri } = await import("./useAuthStore");

      const { result } = renderHook(() => storeWithoutTauri());

      await act(async () => {
        await result.current.login("browser@test.com", "BrowserPass123!", true);
      });

      // Login must complete in memory even though stronghold persistence throws.
      expect(result.current.isAuthenticated).toBe(true);
      expect(result.current.accessToken).toBe("access-789");
      expect(result.current.user?.email).toBe("browser@test.com");
      vi.doUnmock("@tauri-apps/api/core");
    });
  });
});
