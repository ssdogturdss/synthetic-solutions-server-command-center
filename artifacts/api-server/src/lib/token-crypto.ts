/**
 * AES-256-GCM encryption helpers for agent tokens stored in the database.
 *
 * Tokens are bearer credentials that authorize privileged operations on enrolled
 * servers, so they must not be stored in plaintext.  The key is derived from
 * SESSION_SECRET (required at runtime; the process is not started without it).
 *
 * Wire format (all hex-encoded, colon-separated):
 *   iv_hex:authTag_hex:ciphertext_hex
 *
 * The stored cipher-text is authenticated (AEAD), so any tampering causes
 * decryption to throw rather than silently return garbage.
 */

import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LEN = 12; // 96-bit recommended IV for GCM
const KEY_LEN = 32; // 256-bit key

/**
 * Derive a stable 32-byte AES key from SESSION_SECRET via scrypt.
 * Salt is hardcoded so the same plaintext always encrypts to the same key
 * (deterministic across restarts, not per-token).
 */
function getKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "SESSION_SECRET environment variable is not set — cannot derive agent token encryption key",
    );
  }
  return crypto.scryptSync(secret, "synthetic-agent-token-enc-v1", KEY_LEN);
}

/**
 * Encrypt a plaintext agent token.
 * Returns a string of the form:  iv_hex:authTag_hex:ciphertext_hex
 */
export function encryptToken(plaintext: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [iv.toString("hex"), authTag.toString("hex"), encrypted.toString("hex")].join(":");
}

/**
 * Decrypt a stored agent token.
 * Throws if the input is malformed or the authentication tag does not match
 * (indicating tampering or key mismatch).
 */
export function decryptToken(stored: string): string {
  const parts = stored.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed stored token: expected iv:authTag:ciphertext");
  }
  const [ivHex, authTagHex, ciphertextHex] = parts as [string, string, string];

  const key = getKey();
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * Returns true if the stored value looks like an encrypted token
 * (iv:authTag:ciphertext, all hex).  Plain hex tokens written before
 * encryption was introduced will fail this test and can be detected.
 */
export function isEncryptedToken(stored: string): boolean {
  const parts = stored.split(":");
  return (
    parts.length === 3 &&
    parts.every((p) => p.length > 0 && /^[0-9a-f]+$/i.test(p))
  );
}
