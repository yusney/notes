import { describe, it, expect } from "vitest";
import {
  DEFAULT_KDF_ITERATIONS,
  MalformedSecretError,
  WrongSecretError,
  createSecretKeyMaterial,
  decryptSecret,
  encryptSecret,
  normalizeRecoveryCode,
  rewrapWithPassword,
  unlockWithPassword,
  unlockWithRecoveryCode,
} from "./secretCrypto";

const FAST = { iterations: 1000 };
const create = (password = "correct horse") => createSecretKeyMaterial(password, FAST);

/** Changes one byte of a base64 string. */
function tamper(base64: string): string {
  const binary = atob(base64);
  const last = String.fromCharCode(binary.charCodeAt(binary.length - 1) ^ 1);
  return btoa(binary.slice(0, -1) + last);
}

const bytes = (base64: string) => atob(base64).length;

describe("createSecretKeyMaterial", () => {
  it("returns a 256-bit extractable AES-GCM key and both wraps", async () => {
    const { masterKey, payload } = await create();

    expect(masterKey.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    expect(masterKey.extractable).toBe(true);
    expect(payload.kdfIterations).toBe(1000);
    expect(bytes(payload.passwordSalt)).toBe(16);
    expect(bytes(payload.recoverySalt)).toBe(16);
    expect(payload.passwordSalt).not.toBe(payload.recoverySalt);
    // 12-byte IV + 32-byte key + 16-byte tag
    expect(bytes(payload.passwordWrappedKey)).toBe(60);
    expect(bytes(payload.recoveryWrappedKey)).toBe(60);
  });

  it("uses 600k iterations by default", async () => {
    expect(DEFAULT_KDF_ITERATIONS).toBe(600_000);
    const { payload } = await createSecretKeyMaterial("pw");
    expect(payload.kdfIterations).toBe(600_000);
  });

  it("formats the recovery code as six groups of four Crockford characters", async () => {
    const { recoveryCode } = await create();
    expect(recoveryCode).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it("never repeats master key or recovery code", async () => {
    const a = await create();
    const b = await create();
    expect(a.recoveryCode).not.toBe(b.recoveryCode);
    const blob = await encryptSecret(a.masterKey, "x");
    await expect(decryptSecret(b.masterKey, blob)).rejects.toBeInstanceOf(WrongSecretError);
  });
});

describe("normalizeRecoveryCode", () => {
  it("trims, uppercases, drops separators and maps look-alikes", () => {
    expect(normalizeRecoveryCode("  abcd-o0iI lL-1z  ")).toBe("ABCD0011111Z");
  });
});

describe("unlocking", () => {
  it("round-trips with the password", async () => {
    const { masterKey, payload } = await create();
    const blob = await encryptSecret(masterKey, "secret ñ 🔐");

    const unlocked = await unlockWithPassword(payload, "correct horse");

    expect(unlocked.extractable).toBe(true);
    expect(await decryptSecret(unlocked, blob)).toBe("secret ñ 🔐");
  });

  it("accepts the same password in another Unicode form", async () => {
    const { payload } = await create("caf\u00e9");
    await expect(unlockWithPassword(payload, "cafe\u0301")).resolves.toBeDefined();
  });

  it("round-trips with the recovery code typed loosely", async () => {
    const { masterKey, recoveryCode, payload } = await create();
    const blob = await encryptSecret(masterKey, "hello");
    const typed = ` ${recoveryCode.toLowerCase().replace(/-/g, " ")} `;

    const unlocked = await unlockWithRecoveryCode(payload, typed);

    expect(await decryptSecret(unlocked, blob)).toBe("hello");
  });

  it("throws WrongSecretError for a wrong password", async () => {
    const { payload } = await create();
    await expect(unlockWithPassword(payload, "nope")).rejects.toBeInstanceOf(WrongSecretError);
  });

  it("throws WrongSecretError for a wrong recovery code", async () => {
    const { payload } = await create();
    await expect(
      unlockWithRecoveryCode(payload, "0000-0000-0000-0000-0000-0000"),
    ).rejects.toBeInstanceOf(WrongSecretError);
  });

  it("fails on a tampered wrapped key", async () => {
    const { payload } = await create();
    const broken = { ...payload, passwordWrappedKey: tamper(payload.passwordWrappedKey) };
    await expect(unlockWithPassword(broken, "correct horse")).rejects.toBeInstanceOf(WrongSecretError);
  });
});

describe("rewrapWithPassword", () => {
  it("changes the password and keeps old blobs decryptable", async () => {
    const { masterKey, payload } = await create("old");
    const blob = await encryptSecret(masterKey, "kept");

    const wrap = await rewrapWithPassword(masterKey, "new", FAST);
    const next = { ...payload, ...wrap };

    expect(wrap.kdfIterations).toBe(1000);
    expect(wrap.passwordSalt).not.toBe(payload.passwordSalt);
    expect(await decryptSecret(await unlockWithPassword(next, "new"), blob)).toBe("kept");
    await expect(unlockWithPassword(next, "old")).rejects.toBeInstanceOf(WrongSecretError);
  });
});

describe("encryptSecret / decryptSecret", () => {
  it("produces a versioned blob with a fresh IV each time", async () => {
    const { masterKey } = await create();

    const a = await encryptSecret(masterKey, "same text");
    const b = await encryptSecret(masterKey, "same text");

    expect(a).toMatch(/^v1:[A-Za-z0-9+/]{16}:[A-Za-z0-9+/]+=*$/);
    expect(a.split(":")[1]).not.toBe(b.split(":")[1]);
    expect(a).not.toContain("same text");
  });

  it("round-trips empty and large text", async () => {
    const { masterKey } = await create();
    for (const text of ["", "x".repeat(300_000)]) {
      expect(await decryptSecret(masterKey, await encryptSecret(masterKey, text))).toBe(text);
    }
  });

  it("throws WrongSecretError for tampered ciphertext", async () => {
    const { masterKey } = await create();
    const [version, iv, data] = (await encryptSecret(masterKey, "text")).split(":");
    await expect(decryptSecret(masterKey, `${version}:${iv}:${tamper(data)}`)).rejects.toBeInstanceOf(
      WrongSecretError,
    );
  });

  it.each(["", "text", "v2:AAAAAAAAAAAAAAAA:AAAA", "v1:AAAA", "v1:AAAA:AAAA", "v1:!!!!:????", "v1:AAAAAAAAAAAAAAAA:AAAA:x"])(
    "throws MalformedSecretError for %j",
    async (blob) => {
      const { masterKey } = await create();
      await expect(decryptSecret(masterKey, blob)).rejects.toBeInstanceOf(MalformedSecretError);
    },
  );
});
