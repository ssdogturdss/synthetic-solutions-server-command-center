import crypto from "crypto";

const ENCRYPTION_KEY =
  process.env["ENCRYPTION_KEY"] ??
  "00000000000000000000000000000000000000000000000000000000000000000";

const KEY = Buffer.from(
  ENCRYPTION_KEY.length === 64 ? ENCRYPTION_KEY : crypto.scryptSync(ENCRYPTION_KEY, "synthetic-salt", 32).toString("hex"),
  "hex",
);

export function encryptSecret(value: string): { encrypted: string; iv: string } {
  const ivBuf = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, ivBuf);
  const enc = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: Buffer.concat([enc, tag]).toString("base64"),
    iv: ivBuf.toString("hex"),
  };
}

export function decryptSecret(encrypted: string, iv: string): string {
  const ivBuf = Buffer.from(iv, "hex");
  const data = Buffer.from(encrypted, "base64");
  const tag = data.slice(-16);
  const enc = data.slice(0, -16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, ivBuf);
  decipher.setAuthTag(tag);
  return decipher.update(enc) + decipher.final("utf8");
}
