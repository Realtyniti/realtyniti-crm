import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Ask, ChatFacts } from "./brain";

/*
 * The website chat keeps no server-side session: the visitor's browser holds the conversation
 * and sends it back each turn. Every assistant message carries a signature over its text, what
 * it asked and what was known, so a visitor cannot write words into the assistant's mouth or
 * change what the CRM thinks it knows.
 */

function signingKey(): string {
  const own = process.env.CHAT_SIGNING_SECRET;
  if (own) return own;
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // Derived, so no new secret has to be added. A one-way hash: the service key cannot be recovered.
  if (base) return createHash("sha256").update(`realtyniti-chat-signing:${base}`).digest("hex");
  return "local-demo-only";
}

export function signBot(sid: string, m: { text: string; ask: Ask; facts: ChatFacts }, key = signingKey()): string {
  return createHmac("sha256", key).update(JSON.stringify([sid, m.text, m.ask, m.facts])).digest("base64url");
}

export function verifyBot(sid: string, m: { text: string; ask: Ask; facts: ChatFacts; sig?: string }, key = signingKey()): boolean {
  if (!m.sig) return false;
  const want = Buffer.from(signBot(sid, m, key));
  const got = Buffer.from(m.sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/*
 * Abuse protection. Per-IP and per-conversation limits, kept in memory on each server instance
 * (best effort). The real cost cap is that the AI keys are free-tier with no billing, so even a
 * flood can only use up the day's free quota, after which the no-AI script answers.
 */
interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();

export function resetLimits() {
  buckets.clear();
}

export const LIMITS = {
  perIpPer10Min: 30,
  perIpPerDay: 150,
  visitorMessagesPerChat: 40,
};

function hit(key: string, max: number, windowMs: number, now: number): boolean {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= max;
}

/** True when this request is within limits (and counts it). */
export function allowRequest(ip: string, now = Date.now()): boolean {
  if (buckets.size > 20_000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  const short = hit(`ip10:${ip}`, LIMITS.perIpPer10Min, 10 * 60_000, now);
  const day = hit(`ipday:${ip}`, LIMITS.perIpPerDay, 24 * 3600_000, now);
  return short && day;
}

const DEFAULT_ORIGINS = [
  "https://tathyahomes.com",
  "https://www.tathyahomes.com",
  "https://tathyahomes.vercel.app",
  "https://realtyniti.com",
  "https://www.realtyniti.com",
  // The demo page served by the CRM itself (/chat-demo.html).
  "https://realtyniti-crm.vercel.app",
];

export function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  const list = (process.env.CHAT_ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean)) ?? DEFAULT_ORIGINS;
  if (list.includes(origin)) return origin;
  if (process.env.NODE_ENV !== "production" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}
