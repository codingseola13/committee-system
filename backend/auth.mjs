// Password hashing and session tokens.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from "node:crypto";

export function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}

// Signed session tokens: "<userId>.<expiry>.<signature>", signed with SESSION_SECRET
// from .env. The server keeps no session list, so a restart (or a free host waking
// from sleep) does not sign anyone out, and offline work can still sync afterwards.
// Without SESSION_SECRET a random key is used and a restart signs everyone out.
const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString("hex");
if (!process.env.SESSION_SECRET) console.warn("SESSION_SECRET is not set: sessions will end when the API restarts.");
const revoked = new Map(); // token -> expiry, for sign-outs until the token would expire anyway
const sign = (body) => createHmac("sha256", SECRET).update(body).digest("base64url");

export function createSession(userId, hours) {
  const body = `${Buffer.from(userId).toString("base64url")}.${Date.now() + hours * 3600_000}`;
  return `${body}.${sign(body)}`;
}

export function readSession(token) {
  const [id, exp, sig] = String(token).split(".");
  if (!id || !exp || !sig) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Date.now() > Number(exp) || revoked.has(token)) return null;
  return Buffer.from(id, "base64url").toString();
}

export function endSession(token) {
  const exp = Number(String(token).split(".")[1]);
  if (exp) revoked.set(token, exp);
  for (const [t, e] of revoked) if (e < Date.now()) revoked.delete(t);
}
