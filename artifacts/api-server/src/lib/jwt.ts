import jwt from "jsonwebtoken";
import crypto from "crypto";

const ACCESS_SECRET = process.env["JWT_SECRET"] ?? "dev-secret-change-in-prod";
const REFRESH_SECRET =
  process.env["JWT_REFRESH_SECRET"] ?? "dev-refresh-secret-change-in-prod";
const ACCESS_EXPIRES = "15m";
const REFRESH_EXPIRES = "30d";

export interface AccessTokenPayload {
  sub: number; // userId
  email: string;
  role: string;
  type: "access";
}

export interface RefreshTokenPayload {
  sub: number;
  type: "refresh";
  jti: string;
}

export function signAccessToken(payload: Omit<AccessTokenPayload, "type">): string {
  return jwt.sign({ ...payload, type: "access" }, ACCESS_SECRET, {
    expiresIn: ACCESS_EXPIRES,
  });
}

export function signRefreshToken(userId: number): {
  token: string;
  jti: string;
} {
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    { sub: userId, type: "refresh", jti },
    REFRESH_SECRET,
    { expiresIn: REFRESH_EXPIRES },
  );
  return { token, jti };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, ACCESS_SECRET) as unknown as AccessTokenPayload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, REFRESH_SECRET) as unknown as RefreshTokenPayload;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
