import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

export const AUTH_COOKIE = "procureai_session";

interface TokenPayload {
  sub: string;
}

export function signSession(userId: string, secret: string, expiresIn: string): string {
  return jwt.sign({ sub: userId } satisfies TokenPayload, secret, {
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
    algorithm: "HS256",
  });
}

/** Returns the user id, or null if the token is missing, expired or forged. */
export function verifySession(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ["HS256"] }) as TokenPayload;
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);
