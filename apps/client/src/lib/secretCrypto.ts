/**
 * Client-side crypto for secret blocks (WebCrypto only).
 *
 * One random master key encrypts every block. It leaves the device only
 * wrapped: once with a key derived from the secret password, once with a key
 * derived from the recovery code.
 */

export const DEFAULT_KDF_ITERATIONS = 600_000;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const BLOB_VERSION = "v1";
/** Crockford base32: no I, L, O or U. */
const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_CODE_LENGTH = 24;

export interface PasswordWrap {
  kdfIterations: number;
  passwordSalt: string;
  passwordWrappedKey: string;
}

/** What the server stores. One iteration count serves both wraps. */
export interface SecretKeyPayload extends PasswordWrap {
  recoverySalt: string;
  recoveryWrappedKey: string;
}

export interface KdfOptions {
  iterations?: number;
}

/** The password, recovery code or key does not open the data. */
export class WrongSecretError extends Error {
  constructor() {
    super("Wrong secret");
    this.name = "WrongSecretError";
  }
}

/** The data is not something this version can read. */
export class MalformedSecretError extends Error {
  constructor() {
    super("Malformed or unsupported secret data");
    this.name = "MalformedSecretError";
  }
}

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string) {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    throw new MalformedSecretError();
  }
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  // NFC: the same password typed on another system must give the same bytes.
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function decrypt(key: CryptoKey, iv: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data));
  } catch (err) {
    if ((err as { name?: string }).name === "OperationError") throw new WrongSecretError();
    throw err;
  }
}

async function wrap(masterKey: CryptoKey, secret: string, iterations: number) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const wrappingKey = await deriveWrappingKey(secret, salt, iterations);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", masterKey));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, raw));
  raw.fill(0);
  const wrapped = new Uint8Array(IV_BYTES + sealed.length);
  wrapped.set(iv);
  wrapped.set(sealed, IV_BYTES);
  return { salt: toBase64(salt), wrappedKey: toBase64(wrapped) };
}

async function unwrap(secret: string, salt: string, wrappedKey: string, iterations: number) {
  const wrappingKey = await deriveWrappingKey(secret, fromBase64(salt), iterations);
  const wrapped = fromBase64(wrappedKey);
  const raw = await decrypt(wrappingKey, wrapped.slice(0, IV_BYTES), wrapped.slice(IV_BYTES));
  // Extractable so it can be wrapped again when the password changes.
  const masterKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", true, ["encrypt", "decrypt"]);
  raw.fill(0);
  return masterKey;
}

function generateRecoveryCode(): string {
  // 256 is a multiple of 32, so the low five bits are unbiased.
  const chars = Array.from(randomBytes(RECOVERY_CODE_LENGTH), (byte) => RECOVERY_ALPHABET[byte & 31]);
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) groups.push(chars.slice(i, i + 4).join(""));
  return groups.join("-");
}

export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export async function rewrapWithPassword(
  masterKey: CryptoKey,
  newPassword: string,
  { iterations = DEFAULT_KDF_ITERATIONS }: KdfOptions = {},
): Promise<PasswordWrap> {
  const { salt, wrappedKey } = await wrap(masterKey, newPassword, iterations);
  return { kdfIterations: iterations, passwordSalt: salt, passwordWrappedKey: wrappedKey };
}

export async function createSecretKeyMaterial(password: string, { iterations = DEFAULT_KDF_ITERATIONS }: KdfOptions = {}) {
  const masterKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const recoveryCode = generateRecoveryCode();
  const recovery = await wrap(masterKey, normalizeRecoveryCode(recoveryCode), iterations);
  const payload: SecretKeyPayload = {
    ...(await rewrapWithPassword(masterKey, password, { iterations })),
    recoverySalt: recovery.salt,
    recoveryWrappedKey: recovery.wrappedKey,
  };
  return { masterKey, recoveryCode, payload };
}

export function unlockWithPassword(payload: SecretKeyPayload, password: string): Promise<CryptoKey> {
  return unwrap(password, payload.passwordSalt, payload.passwordWrappedKey, payload.kdfIterations);
}

export function unlockWithRecoveryCode(payload: SecretKeyPayload, code: string): Promise<CryptoKey> {
  return unwrap(normalizeRecoveryCode(code), payload.recoverySalt, payload.recoveryWrappedKey, payload.kdfIterations);
}

/** `v1:<base64 iv>:<base64 ciphertext>` */
export async function encryptSecret(masterKey: CryptoKey, plaintext: string): Promise<string> {
  const iv = randomBytes(IV_BYTES);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    masterKey,
    new TextEncoder().encode(plaintext),
  );
  return `${BLOB_VERSION}:${toBase64(iv)}:${toBase64(new Uint8Array(sealed))}`;
}

export async function decryptSecret(masterKey: CryptoKey, blob: string): Promise<string> {
  const [version, iv, data, ...rest] = blob.split(":");
  if (version !== BLOB_VERSION || !iv || !data || rest.length > 0) throw new MalformedSecretError();
  const ivBytes = fromBase64(iv);
  const dataBytes = fromBase64(data);
  // A GCM tag alone is 16 bytes.
  if (ivBytes.length !== IV_BYTES || dataBytes.length < 16) throw new MalformedSecretError();
  return new TextDecoder().decode(await decrypt(masterKey, ivBytes, dataBytes));
}
