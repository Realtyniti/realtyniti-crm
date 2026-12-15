import { NextResponse } from "next/server";
import { apiDenied } from "@/lib/auth/api";
import { connectWhatsAppWebhook, graph } from "@/lib/intake/meta";

/**
 * Run once, within 24 hours of connecting the WhatsApp Business app number (coexistence):
 * subscribes the app to the WhatsApp account, then asks Meta to copy the app's contacts and
 * chat history to the CRM's webhook. Meta allows each sync once. Sends no message. Owner only.
 */
export async function POST() {
  const denied = await apiDenied("settings");
  if (denied) return denied;
  const env = process.env;
  const missing = ["META_APP_ID", "META_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID"].filter(
    (k) => !env[k],
  );
  if (missing.length) return NextResponse.json({ error: `Missing: ${missing.join(", ")}` }, { status: 400 });
  const base = (env.APP_URL || "https://realtyniti-crm.vercel.app").replace(/\/$/, "");
  const steps = await connectWhatsAppWebhook({
    appId: env.META_APP_ID!,
    appSecret: env.META_APP_SECRET!,
    callbackUrl: `${base}/api/whatsapp`,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN!,
    wabaId: env.WHATSAPP_BUSINESS_ACCOUNT_ID!,
    token: env.WHATSAPP_TOKEN!,
  });
  for (const sync of ["smb_app_state_sync", "history"]) {
    try {
      const r = await graph(`${env.WHATSAPP_PHONE_NUMBER_ID}/smb_app_data`, env.WHATSAPP_TOKEN!, env.META_APP_SECRET, {
        method: "POST",
        params: { messaging_product: "whatsapp", sync_type: sync },
      });
      steps.push({ step: `sync ${sync === "history" ? "chat history" : "contacts"}`, ok: true, detail: JSON.stringify(r).slice(0, 300) });
    } catch (e) {
      steps.push({ step: `sync ${sync === "history" ? "chat history" : "contacts"}`, ok: false, detail: (e as Error).message });
    }
  }
  const ok = steps.every((s) => s.ok);
  return NextResponse.json({ ok, steps }, { status: ok ? 200 : 502 });
}
