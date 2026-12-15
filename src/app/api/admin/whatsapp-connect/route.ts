import { NextResponse } from "next/server";
import { apiDenied } from "@/lib/auth/api";
import { connectWhatsAppWebhook } from "@/lib/intake/meta";

/**
 * Points Meta's WhatsApp webhook at the CRM using the secrets already in Vercel, so the verify
 * token never has to be typed anywhere. It only sets where Meta delivers messages: nothing is
 * sent, and the sending switches are untouched. Owner only.
 */
export async function POST() {
  const denied = await apiDenied("settings");
  if (denied) return denied;
  const env = process.env;
  const missing = ["META_APP_ID", "META_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"].filter((k) => !env[k]);
  if (missing.length) return NextResponse.json({ error: `Missing: ${missing.join(", ")}` }, { status: 400 });
  const base = (env.APP_URL || "https://realtyniti-crm.vercel.app").replace(/\/$/, "");
  const steps = await connectWhatsAppWebhook({
    appId: env.META_APP_ID!,
    appSecret: env.META_APP_SECRET!,
    callbackUrl: `${base}/api/whatsapp`,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN!,
    wabaId: env.WHATSAPP_BUSINESS_ACCOUNT_ID || null,
    token: env.WHATSAPP_TOKEN || null,
  });
  const ok = steps.every((s) => s.ok);
  return NextResponse.json({ ok, steps }, { status: ok ? 200 : 502 });
}
