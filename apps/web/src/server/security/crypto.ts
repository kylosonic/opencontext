import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { authSecret, dataEncryptionKeys } from "@opencontext/config";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const CURRENT_VERSION = "v2";

export interface CredentialCipherProfile {
  salt: string;
  info: string;
}

function deriveKey(root: string, profile: CredentialCipherProfile): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(root, "utf8"),
      Buffer.from(profile.salt, "utf8"),
      Buffer.from(profile.info, "utf8"),
      KEY_BYTES,
    ),
  );
}

function keyId(root: string, profile: CredentialCipherProfile): string {
  return createHash("sha256")
    .update("opencontext-data-key:")
    .update(root, "utf8")
    .update(":")
    .update(profile.info, "utf8")
    .digest("hex")
    .slice(0, 16);
}

function malformed(): Error {
  return new Error("Stored credential is malformed or could not be decrypted");
}

export function encryptCredential(
  plaintext: string,
  profile: CredentialCipherProfile,
): string {
  const root = dataEncryptionKeys().current;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, deriveKey(root, profile), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return [
    CURRENT_VERSION,
    keyId(root, profile),
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function decryptV2(
  parts: string[],
  profile: CredentialCipherProfile,
): string {
  const [, encryptedKeyId, ivRaw, tagRaw, ciphertextRaw, ...extra] = parts;
  if (
    !encryptedKeyId ||
    !ivRaw ||
    !tagRaw ||
    !ciphertextRaw ||
    extra.length > 0
  ) {
    throw malformed();
  }
  const iv = Buffer.from(ivRaw, "base64url");
  const tag = Buffer.from(tagRaw, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw malformed();
  const ciphertext = Buffer.from(ciphertextRaw, "base64url");
  const { current, previous } = dataEncryptionKeys();
  const root = [current, ...previous].find(
    (candidate) => keyId(candidate, profile) === encryptedKeyId,
  );
  if (!root) throw malformed();
  try {
    const decipher = createDecipheriv(ALGORITHM, deriveKey(root, profile), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw malformed();
  }
}

function decryptV1(
  parts: string[],
  profile: CredentialCipherProfile,
): string {
  const [, ivRaw, tagRaw, ciphertextRaw, ...extra] = parts;
  if (!ivRaw || !tagRaw || !ciphertextRaw || extra.length > 0) {
    throw malformed();
  }
  const iv = Buffer.from(ivRaw, "base64url");
  const tag = Buffer.from(tagRaw, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw malformed();
  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      deriveKey(authSecret(), profile),
      iv,
    );
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextRaw, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw malformed();
  }
}

/** Decrypt current key-id ciphertext, ordered previous keys, or legacy v1 data. */
export function decryptCredential(
  encrypted: string,
  profile: CredentialCipherProfile,
): string {
  const parts = encrypted.split(".");
  if (parts[0] === CURRENT_VERSION) return decryptV2(parts, profile);
  if (parts[0] === "v1") return decryptV1(parts, profile);
  throw malformed();
}
