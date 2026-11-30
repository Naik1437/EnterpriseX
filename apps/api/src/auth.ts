import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { db } from "./db.js";
import { verifyPassword } from "./password.js";
import { redisClient } from "./redis.js";

export const auth = Router();
const key = () => {
  const value = process.env.JWT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) throw new Error("JWT configuration missing");
  return Buffer.from(value);
};
const dummyHash = "0".repeat(32) + ":" + "0".repeat(128);
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const refresh = () => randomBytes(32).toString("hex");
const expiry = () => new Date(Date.now() + 7 * 86400_000);
const cookie = () => ({
  httpOnly: true, sameSite: "strict" as const, secure: process.env.COOKIE_SECURE !== "false",
  path: "/api/v1",
});
const denied = (res: Response) => res.status(401).json({ error: { code: "UNAUTHORIZED", requestId: res.locals.requestId } });
const setAccess = async (res: Response, userId: string, familyId: string) => {
  const jwt = await new SignJWT({ sid: familyId }).setProtectedHeader({ alg: "HS256" })
    .setSubject(userId).setIssuer("enterprisex").setAudience("erp-api")
    .setIssuedAt().setExpirationTime("10m").sign(key());
  res.cookie("erp_access", jwt, { ...cookie(), maxAge: 600_000 });
};
const credentials = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }).strict();

auth.use((req, res, next) => {
  if (req.method === "POST" && (!process.env.WEB_ORIGIN || !process.env.WEB_ORIGIN.split(",").includes(req.get("origin") ?? ""))) {
    res.status(403).json({ error: { code: "ORIGIN_DENIED", requestId: res.locals.requestId } });
    return;
  }
  next();
});
auth.post("/login", async (req, res) => {
  const input = credentials.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: { code: "INVALID_INPUT", requestId: res.locals.requestId } });
  key();
  const email = input.data.email.toLowerCase();
  const attempts = await redisClient().eval(
    "local n=redis.call(\"INCR\",KEYS[1]); if n==1 then redis.call(\"EXPIRE\",KEYS[1],60) end; return n",
    1, "login:" + digest(email),
  );
  if (Number(attempts) > 12) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ error: { code: "LOGIN_RATE_LIMIT", requestId: res.locals.requestId } });
  }
  const user = await db.user.findUnique({ where: { email } });
  const matches = await verifyPassword(input.data.password, user?.passwordHash ?? dummyHash);
  if (!user?.active || !matches) return denied(res);
  const token = refresh();
  const session = await db.refreshSession.create({ data: {
    userId: user.id, organizationId: user.organizationId, familyId: randomUUID(),
    tokenHash: digest(token), expiresAt: expiry(),
  } });
  await setAccess(res, user.id, session.familyId);
  return res.cookie("erp_refresh", token, { ...cookie(), maxAge: 7 * 86400_000 }).status(204).end();
});

auth.post("/refresh", async (req, res) => {
  const raw = req.cookies.erp_refresh;
  if (typeof raw !== "string" || !/^[a-f0-9]{64}$/.test(raw)) return denied(res);
  key();
  const token = refresh();
  const info = await db.$transaction(async tx => {
    const previous = await tx.refreshSession.findUnique({ where: { tokenHash: digest(raw) }, include: { user: true } });
    if (!previous) return null;
    // Serialize rotation and family revocation even when different generations are presented.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${previous.familyId}, 0))::text`;
    const current = await tx.refreshSession.findUniqueOrThrow({ where: { id: previous.id } });
    if (current.usedAt) {
      await tx.refreshSession.updateMany({ where: { familyId: current.familyId }, data: { revokedAt: new Date() } });
      return null;
    }
    if (current.revokedAt || current.expiresAt <= new Date() || !previous.user.active) return null;
    await tx.refreshSession.update({ where: { id: current.id }, data: { usedAt: new Date() } });
    await tx.refreshSession.create({ data: {
      tokenHash: digest(token), familyId: current.familyId, userId: current.userId,
      organizationId: current.organizationId, expiresAt: current.expiresAt,
    } });
    return current;
  });
  if (!info) return denied(res);
  await setAccess(res, info.userId, info.familyId);
  return res.cookie("erp_refresh", token, { ...cookie(), expires: info.expiresAt }).status(204).end();
});

auth.post("/logout", async (req, res) => {
  const raw = req.cookies.erp_refresh;
  if (typeof raw === "string" && /^[a-f0-9]{64}$/.test(raw)) {
    await db.$transaction(async tx => {
      const session = await tx.refreshSession.findUnique({ where: { tokenHash: digest(raw) } });
      if (!session) return;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${session.familyId}, 0))::text`;
      await tx.refreshSession.updateMany({ where: { familyId: session.familyId }, data: { revokedAt: new Date() } });
    });
  }
  return res.clearCookie("erp_access", cookie()).clearCookie("erp_refresh", cookie()).status(204).end();
});

export async function actor(raw: unknown) {
  if (typeof raw !== "string") return null;
  const signingKey = key();
  const claims = await jwtVerify(raw, signingKey, {
    issuer: "enterprisex", audience: "erp-api", algorithms: ["HS256"],
  }).then(result => result.payload, () => null);
  if (!claims?.sub || typeof claims.sid !== "string") return null;
  const session = await db.refreshSession.findFirst({ where: {
    userId: claims.sub, familyId: claims.sid, usedAt: null, revokedAt: null,
    expiresAt: { gt: new Date() }, user: { active: true },
  }, include: { user: { include: { grant_user: true } } } });
  return session?.user ?? null;
}
