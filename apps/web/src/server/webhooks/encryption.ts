import { decryptCredential, encryptCredential } from "@/server/security/crypto";

const PROFILE = {
  salt: "opencontext-webhook-secret-salt-v1",
  info: "opencontext-webhook-endpoint-key-v1",
} as const;

/** Encrypt an endpoint secret with the versioned data-encryption key ring. */
export function encryptWebhookSecret(secret: string): string {
  return encryptCredential(secret, PROFILE);
}

/** Decrypt a stored webhook endpoint secret; malformed values fail closed. */
export function decryptWebhookSecret(encrypted: string): string {
  return decryptCredential(encrypted, PROFILE);
}
