import { decryptCredential, encryptCredential } from "@/server/security/crypto";

const PROFILE = {
  salt: "opencontext-connector-secret-salt-v1",
  info: "opencontext-connector-credential-key-v1",
} as const;

/** Encrypt a workspace connector token before persistence. */
export function encryptConnectorSecret(secret: string): string {
  return encryptCredential(secret, PROFILE);
}

/** Decrypt a connector token; malformed or tampered values fail closed. */
export function decryptConnectorSecret(encrypted: string): string {
  return decryptCredential(encrypted, PROFILE);
}
