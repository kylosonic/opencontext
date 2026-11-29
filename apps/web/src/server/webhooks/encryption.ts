import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { authSecret } from "@opencontext/config";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function encryptionKey(): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(authSecret(), "utf8"),
      Buffer.from("opencontext-webhook-secret-salt-v1", "utf8"),
      Buffer.from("opencontext-webhook-endpoint-key-v1", "utf8"),
      KEY_BYTES,
    ),
  );
}

/** AES-256-GCM encrypt an endpoint secret with a key derived from AUTH_SECRET. */
export function encryptWebhookSecret(secret: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, ciphertext]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/** Decrypt a stored webhook endpoint secret; malformed values fail closed. */
export function decryptWebhookSecret(encrypted: string): string {
  const [version, ivRaw, tagRaw, ciphertextRaw, ...extra] = encrypted.split(".");
  if (
    version !== VERSION ||
    !ivRaw ||
    !tagRaw ||
    !ciphertextRaw ||
    extra.length > 0
  ) {
    throw new Error("Stored webhook secret is malformed");
  }
  const iv = Buffer.from(ivRaw, "base64url");
  const tag = Buffer.from(tagRaw, "base64url");
  const ciphertext = Buffer.from(ciphertextRaw, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error("Stored webhook secret is malformed");
  }
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
