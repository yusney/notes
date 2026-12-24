import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/client")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

// Only the key creation picks its own iteration count; keep it fast.
vi.mock("../lib/secretCrypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/secretCrypto")>();
  return {
    ...actual,
    createSecretKeyMaterial: (password: string) =>
      actual.createSecretKeyMaterial(password, { iterations: 1000 }),
  };
});

import { apiClient, ApiClientError, NetworkError } from "../api/client";
import {
  WrongSecretError,
  createSecretKeyMaterial,
  rewrapWithPassword,
  unlockWithPassword,
  unlockWithRecoveryCode,
} from "../lib/secretCrypto";
import { useAuthStore } from "./useAuthStore";
import {
  SECRET_KEY_AUTO_LOCK_MS,
  SECRET_KEY_CACHE_KEY,
  SecretKeyExistsError,
  SecretLockedError,
  useSecretKeyStore,
} from "./useSecretKeyStore";

const URL = "/api/user/secret-key";
const get = vi.mocked(apiClient.get);
const post = vi.mocked(apiClient.post);
const put = vi.mocked(apiClient.put);
const store = () => useSecretKeyStore.getState();
const user = (id: string) => ({ id, name: id, email: `${id}@example.com` }) as never;

/** A key as the server holds it, with password "pw". */
async function serverKey(password = "pw") {
  const material = await createSecretKeyMaterial(password);
  return { ...material, dto: { ...material.payload, updatedAt: "2026-01-01T00:00:00Z" } };
}

async function unlocked() {
  const key = await serverKey();
  get.mockResolvedValue(key.dto);
  await store().load();
  await store().unlock("pw");
  return key;
}

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ user: user("u1") });
  store().reset();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("load", () => {
  it("starts unknown", () => {
    expect(store().status).toBe("unknown");
  });

  it("is locked when the server has a key, and caches the wrapped payload", async () => {
    const { dto, payload } = await serverKey();
    get.mockResolvedValue(dto);

    await store().load();

    expect(get).toHaveBeenCalledWith(URL);
    expect(store().status).toBe("locked");
    expect(store().payload).toEqual(payload);
    expect(JSON.parse(localStorage.getItem(SECRET_KEY_CACHE_KEY)!)).toEqual({ userId: "u1", payload });
  });

  it("is none on 404 and drops the cached payload", async () => {
    localStorage.setItem(SECRET_KEY_CACHE_KEY, "{}");
    get.mockRejectedValue(new ApiClientError("Not found", 404));

    await store().load();

    expect(store().status).toBe("none");
    expect(store().payload).toBeNull();
    expect(localStorage.getItem(SECRET_KEY_CACHE_KEY)).toBeNull();
  });

  it.each([new NetworkError(), new ApiClientError("Server error", 503)])(
    "falls back to the cached payload on %s, so unlock works offline",
    async (error) => {
      const { payload } = await serverKey();
      localStorage.setItem(SECRET_KEY_CACHE_KEY, JSON.stringify({ userId: "u1", payload }));
      get.mockRejectedValue(error);

      await store().load();
      expect(store().status).toBe("locked");
      await store().unlock("pw");

      expect(store().status).toBe("unlocked");
    },
  );

  it("stays unknown offline without a cache, or with another user's cache", async () => {
    get.mockRejectedValue(new NetworkError());
    await store().load();
    expect(store().status).toBe("unknown");

    const { payload } = await serverKey();
    localStorage.setItem(SECRET_KEY_CACHE_KEY, JSON.stringify({ userId: "other", payload }));
    await store().load();
    expect(store().status).toBe("unknown");

    localStorage.setItem(SECRET_KEY_CACHE_KEY, "not json");
    await store().load();
    expect(store().status).toBe("unknown");
  });

  it("rethrows other server rejections", async () => {
    get.mockRejectedValue(new ApiClientError("Forbidden", 403));
    await expect(store().load()).rejects.toThrow("Forbidden");
    expect(store().status).toBe("unknown");
  });

  it("keeps an unlocked key unlocked", async () => {
    await unlocked();
    await store().load();
    expect(store().status).toBe("unlocked");
  });
});

describe("setup", () => {
  it("posts only wrapped material, returns the recovery code and ends unlocked", async () => {
    post.mockResolvedValue({});

    const code = await store().setup("my password");

    const [url, body] = post.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe(URL);
    expect(Object.keys(body).sort()).toEqual([
      "kdfIterations",
      "passwordSalt",
      "passwordWrappedKey",
      "recoverySalt",
      "recoveryWrappedKey",
    ]);
    expect(JSON.stringify(body)).not.toContain("my password");
    expect(JSON.stringify(body)).not.toContain(code);
    expect(store().status).toBe("unlocked");
    await expect(unlockWithRecoveryCode(store().payload!, code)).resolves.toBeDefined();
    expect(await store().decrypt(await store().encrypt("hi"))).toBe("hi");
  });

  it("on 409 loads the existing key, stays locked and throws SecretKeyExistsError", async () => {
    const { dto, payload } = await serverKey();
    post.mockRejectedValue(new ApiClientError("Conflict", 409));
    get.mockResolvedValue(dto);

    await expect(store().setup("other")).rejects.toBeInstanceOf(SecretKeyExistsError);

    expect(store().status).toBe("locked");
    expect(store().payload).toEqual(payload);
  });

  it("changes nothing when the request fails", async () => {
    post.mockRejectedValue(new NetworkError());
    await expect(store().setup("pw")).rejects.toBeInstanceOf(NetworkError);
    expect(store().status).toBe("unknown");
    expect(localStorage.getItem(SECRET_KEY_CACHE_KEY)).toBeNull();
  });
});

describe("unlock", () => {
  it("loads first when needed", async () => {
    const { dto } = await serverKey();
    get.mockResolvedValue(dto);
    await store().unlock("pw");
    expect(store().status).toBe("unlocked");
  });

  it("stays locked on a wrong password", async () => {
    const { dto } = await serverKey();
    get.mockResolvedValue(dto);
    await store().load();

    await expect(store().unlock("bad")).rejects.toBeInstanceOf(WrongSecretError);
    expect(store().status).toBe("locked");
  });

  it("picks up a password changed on another device", async () => {
    const key = await serverKey("old");
    get.mockResolvedValue(key.dto);
    await store().load();
    const wrap = await rewrapWithPassword(key.masterKey, "new", { iterations: 1000 });
    get.mockResolvedValue({ ...key.dto, ...wrap });

    await store().unlock("new");

    expect(store().status).toBe("unlocked");
  });

  it("does not unlock if locked while the key was being derived", async () => {
    const { dto } = await serverKey();
    get.mockResolvedValue(dto);
    await store().load();

    const pending = store().unlock("pw");
    store().lock();
    await pending;

    expect(store().status).toBe("locked");
  });
});

describe("recover", () => {
  it("sets a new password wrap with the same iterations and ends unlocked", async () => {
    const key = await serverKey();
    get.mockResolvedValue(key.dto);
    put.mockResolvedValue({});

    await store().recover(key.recoveryCode, "brand new");

    const [url, body] = put.mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe(URL);
    expect(Object.keys(body).sort()).toEqual(["kdfIterations", "passwordSalt", "passwordWrappedKey"]);
    // One iteration count serves both wraps, so it must not change.
    expect(body.kdfIterations).toBe(1000);
    expect(store().status).toBe("unlocked");
    await expect(unlockWithPassword(store().payload!, "brand new")).resolves.toBeDefined();
    await expect(unlockWithRecoveryCode(store().payload!, key.recoveryCode)).resolves.toBeDefined();
  });

  it("sends nothing on a wrong code", async () => {
    const { dto } = await serverKey();
    get.mockResolvedValue(dto);

    await expect(store().recover("0000", "new")).rejects.toBeInstanceOf(WrongSecretError);

    expect(put).not.toHaveBeenCalled();
    expect(store().status).toBe("locked");
  });
});

describe("changePassword", () => {
  it("re-wraps the same master key and keeps old blobs readable", async () => {
    await unlocked();
    const blob = await store().encrypt("kept");
    put.mockResolvedValue({});

    await store().changePassword("pw", "next");

    store().lock();
    await store().unlock("next");
    expect(await store().decrypt(blob)).toBe("kept");
  });

  it("sends nothing when the current password is wrong", async () => {
    await unlocked();
    await expect(store().changePassword("bad", "next")).rejects.toBeInstanceOf(WrongSecretError);
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps the old wrap when the request fails, and is none on 404", async () => {
    const { payload } = await unlocked();
    put.mockRejectedValueOnce(new NetworkError());
    await expect(store().changePassword("pw", "next")).rejects.toBeInstanceOf(NetworkError);
    expect(store().payload).toEqual(payload);

    put.mockRejectedValueOnce(new ApiClientError("Not found", 404));
    await expect(store().changePassword("pw", "next")).rejects.toThrow("Not found");
    expect(store().status).toBe("none");
    expect(localStorage.getItem(SECRET_KEY_CACHE_KEY)).toBeNull();
  });
});

describe("locking", () => {
  it("throws SecretLockedError when encrypting or decrypting while locked", async () => {
    await unlocked();
    const blob = await store().encrypt("x");
    store().lock();

    expect(store().status).toBe("locked");
    await expect(store().encrypt("x")).rejects.toBeInstanceOf(SecretLockedError);
    await expect(store().decrypt(blob)).rejects.toBeInstanceOf(SecretLockedError);
  });

  it("locks 5 minutes after unlocking", async () => {
    expect(SECRET_KEY_AUTO_LOCK_MS).toBe(5 * 60_000);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await unlocked();

    vi.advanceTimersByTime(SECRET_KEY_AUTO_LOCK_MS - 1);
    expect(store().status).toBe("unlocked");
    vi.advanceTimersByTime(1);
    expect(store().status).toBe("locked");
  });

  it.each(["encrypt", "decrypt"] as const)("%s restarts the auto-lock timer", async (action) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await unlocked();
    const blob = await store().encrypt("x");

    vi.advanceTimersByTime(SECRET_KEY_AUTO_LOCK_MS - 1);
    await store()[action](action === "encrypt" ? "y" : blob);
    vi.advanceTimersByTime(SECRET_KEY_AUTO_LOCK_MS - 1);
    expect(store().status).toBe("unlocked");
    vi.advanceTimersByTime(1);
    expect(store().status).toBe("locked");
  });

  it("refuses to use an expired key when the timer did not run (device asleep)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await unlocked();

    vi.setSystemTime(Date.now() + SECRET_KEY_AUTO_LOCK_MS + 1);

    await expect(store().encrypt("x")).rejects.toBeInstanceOf(SecretLockedError);
    expect(store().status).toBe("locked");
  });

  it("never puts the master key or secrets in localStorage", async () => {
    await unlocked();
    const cached = JSON.parse(localStorage.getItem(SECRET_KEY_CACHE_KEY)!);
    expect(localStorage.length).toBe(1);
    expect(Object.keys(cached.payload)).toHaveLength(5);
  });
});

describe("sign-out", () => {
  it("drops the key and the cached payload", async () => {
    await unlocked();

    useAuthStore.setState({ user: null });

    expect(store().status).toBe("unknown");
    expect(store().payload).toBeNull();
    expect(localStorage.getItem(SECRET_KEY_CACHE_KEY)).toBeNull();
    await expect(store().encrypt("x")).rejects.toBeInstanceOf(SecretLockedError);
  });

  it("keeps the key when the same user's profile is refreshed", async () => {
    await unlocked();
    useAuthStore.setState({ user: user("u1") });
    expect(store().status).toBe("unlocked");
  });

  it("ignores a load answered after sign-out", async () => {
    const { dto } = await serverKey();
    let answer!: (value: unknown) => void;
    get.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    const pending = store().load();

    useAuthStore.setState({ user: null });
    answer(dto);
    await pending;

    expect(store().status).toBe("unknown");
    expect(localStorage.getItem(SECRET_KEY_CACHE_KEY)).toBeNull();
  });
});
