import { create } from "zustand";
import { apiClient, ApiClientError, NetworkError } from "../api/client";
import {
  WrongSecretError,
  createSecretKeyMaterial,
  decryptSecret,
  encryptSecret,
  rewrapWithPassword,
  unlockWithPassword,
  unlockWithRecoveryCode,
  type PasswordWrap,
  type SecretKeyPayload,
} from "../lib/secretCrypto";
import { useAuthStore } from "./useAuthStore";

/** The key is dropped this long after its last use. */
export const SECRET_KEY_AUTO_LOCK_MS = 5 * 60_000;
/** localStorage copy of the wrapped payload, so unlocking works offline. */
export const SECRET_KEY_CACHE_KEY = "notes.secretKeyPayload";

const URL = "/api/user/secret-key";

export type SecretKeyStatus = "unknown" | "none" | "locked" | "unlocked";

export class SecretLockedError extends Error {
  constructor() {
    super("Secret blocks are locked");
    this.name = "SecretLockedError";
  }
}

/** Setup was refused: the account already has a key (made on another device). */
export class SecretKeyExistsError extends Error {
  constructor() {
    super("A secret key already exists");
    this.name = "SecretKeyExistsError";
  }
}

interface SecretKeyState {
  status: SecretKeyStatus;
  payload: SecretKeyPayload | null;
  /** Memory only; never persisted. */
  masterKey: CryptoKey | null;

  load: () => Promise<void>;
  /** Creates the key and returns the recovery code, which is shown once. */
  setup: (password: string) => Promise<string>;
  unlock: (password: string) => Promise<void>;
  recover: (recoveryCode: string, newPassword: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  lock: () => void;
  encrypt: (plaintext: string) => Promise<string>;
  decrypt: (blob: string) => Promise<string>;
  /** Forgets everything, including the offline copy (sign-out). */
  reset: () => void;
}

// An operation that started before a sign-out or a lock must not undo it.
let session = 0;
let lockCount = 0;
let lockTimer: ReturnType<typeof setTimeout> | undefined;
let expiresAt = 0;

/** Only the stored fields: the server's answer also carries `updatedAt`. */
function toPayload(dto: SecretKeyPayload): SecretKeyPayload {
  return {
    kdfIterations: dto.kdfIterations,
    passwordSalt: dto.passwordSalt,
    passwordWrappedKey: dto.passwordWrappedKey,
    recoverySalt: dto.recoverySalt,
    recoveryWrappedKey: dto.recoveryWrappedKey,
  };
}

function writeCache(payload: SecretKeyPayload) {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return;
  try {
    localStorage.setItem(SECRET_KEY_CACHE_KEY, JSON.stringify({ userId, payload }));
  } catch {
    // Without the copy, unlocking just needs the network.
  }
}

/** The copy of the signed-in user only. */
function readCache(): SecretKeyPayload | null {
  try {
    const cache = JSON.parse(localStorage.getItem(SECRET_KEY_CACHE_KEY) ?? "null");
    return cache && cache.userId === useAuthStore.getState().user?.id ? cache.payload : null;
  } catch {
    return null;
  }
}

/** No answer, or the server failed: not a statement about the key. */
const isUnreachable = (err: unknown) =>
  err instanceof NetworkError || (err instanceof ApiClientError && err.statusCode >= 500);

export const useSecretKeyStore = create<SecretKeyState>((set, get) => {
  /** Drops the key and its timer. */
  const dropKey = () => {
    clearTimeout(lockTimer);
    set({ masterKey: null });
  };

  const armTimer = () => {
    clearTimeout(lockTimer);
    expiresAt = Date.now() + SECRET_KEY_AUTO_LOCK_MS;
    lockTimer = setTimeout(() => get().lock(), SECRET_KEY_AUTO_LOCK_MS);
  };

  const setNone = () => {
    dropKey();
    localStorage.removeItem(SECRET_KEY_CACHE_KEY);
    set({ status: "none", payload: null });
  };

  const holdPayload = (payload: SecretKeyPayload) => {
    writeCache(payload);
    set({ payload, status: get().masterKey ? "unlocked" : "locked" });
  };

  /** Unlocks, unless signed out or locked since `started`. */
  const holdKey = (masterKey: CryptoKey, started: { session: number; lockCount: number }) => {
    if (started.session !== session || started.lockCount !== lockCount) return;
    set({ masterKey, status: "unlocked" });
    armTimer();
  };

  const now = () => ({ session, lockCount });

  const requirePayload = async () => {
    if (!get().payload) await get().load();
    const { payload } = get();
    if (!payload) throw new Error("No secret key available");
    return payload;
  };

  /** The key for one use; restarts the auto-lock timer. */
  const useKey = () => {
    // Timers can be late after the device sleeps.
    if (get().masterKey && Date.now() >= expiresAt) get().lock();
    const { masterKey } = get();
    if (!masterKey) throw new SecretLockedError();
    armTimer();
    return masterKey;
  };

  const saveWrap = async (masterKey: CryptoKey, payload: SecretKeyPayload, newPassword: string) => {
    const started = now();
    // The recovery wrap shares the iteration count, so it must not change.
    const wrap: PasswordWrap = await rewrapWithPassword(masterKey, newPassword, {
      iterations: payload.kdfIterations,
    });
    try {
      await apiClient.put(URL, wrap);
    } catch (err) {
      if (started.session === session && err instanceof ApiClientError && err.statusCode === 404) setNone();
      throw err;
    }
    if (started.session !== session) return;
    holdPayload({ ...payload, ...wrap });
    holdKey(masterKey, started);
  };

  return {
    status: "unknown",
    payload: null,
    masterKey: null,

    load: async () => {
      const started = session;
      try {
        const dto = await apiClient.get<SecretKeyPayload>(URL);
        if (started === session) holdPayload(toPayload(dto));
      } catch (err) {
        if (started !== session) return;
        if (err instanceof ApiClientError && err.statusCode === 404) return setNone();
        if (!isUnreachable(err)) throw err;
        const cached = get().payload ?? readCache();
        if (cached) set({ payload: cached, status: get().masterKey ? "unlocked" : "locked" });
      }
    },

    setup: async (password) => {
      const started = now();
      const { masterKey, recoveryCode, payload } = await createSecretKeyMaterial(password);
      try {
        await apiClient.post(URL, payload);
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 409) {
          await get().load();
          throw new SecretKeyExistsError();
        }
        throw err;
      }
      if (started.session === session) {
        holdPayload(payload);
        holdKey(masterKey, started);
      }
      return recoveryCode;
    },

    unlock: async (password) => {
      const started = now();
      const payload = await requirePayload();
      let masterKey: CryptoKey;
      try {
        masterKey = await unlockWithPassword(payload, password);
      } catch (err) {
        if (!(err instanceof WrongSecretError)) throw err;
        // The password may have been changed on another device.
        await get().load().catch(() => undefined);
        const latest = get().payload;
        if (!latest || latest.passwordWrappedKey === payload.passwordWrappedKey) throw err;
        masterKey = await unlockWithPassword(latest, password);
      }
      holdKey(masterKey, started);
    },

    recover: async (recoveryCode, newPassword) => {
      const payload = await requirePayload();
      const masterKey = await unlockWithRecoveryCode(payload, recoveryCode);
      await saveWrap(masterKey, payload, newPassword);
    },

    changePassword: async (currentPassword, newPassword) => {
      const payload = await requirePayload();
      const masterKey = await unlockWithPassword(payload, currentPassword);
      await saveWrap(masterKey, payload, newPassword);
    },

    lock: () => {
      lockCount++;
      dropKey();
      if (get().status === "unlocked") set({ status: "locked" });
    },

    encrypt: async (plaintext) => encryptSecret(useKey(), plaintext),

    decrypt: async (blob) => decryptSecret(useKey(), blob),

    reset: () => {
      session++;
      dropKey();
      localStorage.removeItem(SECRET_KEY_CACHE_KEY);
      set({ status: "unknown", payload: null });
    },
  };
});

// Signing out (or the session ending, or another account) forgets the key.
useAuthStore.subscribe((state, previous) => {
  if (previous.user && state.user?.id !== previous.user.id) useSecretKeyStore.getState().reset();
});
