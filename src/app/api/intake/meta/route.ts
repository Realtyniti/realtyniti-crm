import { after, NextResponse } from "next/server";
import { getAuthStore } from "@/lib/auth/session";
import { notifyNewLead, notifyUnusableLead } from "@/lib/push";
import { greetNewLead } from "@/lib/catcher";
import { catcherConfig } from "@/lib/catcher-config";
import { captureLead, LeadError } from "@/lib/leads";
import { fetchMetaLead, formName, leadgenChanges, metaLeadToInput, metaPageFor, pageAccessToken, verifyMetaSignature } from "@/lib/intake/meta";
import { getStore } from "@/lib/store";

/** Meta's one-time webhook verification handshake. */
export function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const token = process.env.META_VERIFY_TOKEN;
  if (token && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === token) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("forbidden", { status: 403 });
}

/** New Meta lead form submissions (Facebook and Instagram lead ads). */
export async function POST(req: Request) {
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) return NextResponse.json({ error: "META_APP_SECRET not set" }, { status: 503 });

  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }

  const store = getStore();
  const results: { leadgen_id: string; ok: boolean; error?: string }[] = [];
  for (const change of leadgenChanges(JSON.parse(raw))) {
    try {
      const page = metaPageFor(change.page_id, process.env);
      if (!page.token) throw new Error(`No Page access token for Page ${change.page_id ?? "(unknown)"}`);
      // META_PAGE_ACCESS_TOKEN is a system-user token; it mints the Page token lead retrieval needs.
      const token = change.page_id ? await pageAccessToken(change.page_id, page.token, appSecret) : page.token;
      const lead = await fetchMetaLead(change.leadgen_id, token, appSecret);
      // A live enquiry: it may get automatic WhatsApp messages once the switches allow (the backfill never does).
      const input = metaLeadToInput(lead, page.brand);
      let result;
      try {
        result = await captureLead(store, { ...input, live_enquiry: true });
      } catch (e) {
        if (!(e instanceof LeadError)) throw e;
        // No usable phone (a typo, or Meta's test tool): a retry can't fix it, so accept it and
        // alert the team. The full lead stays in Meta's Leads Center.
        console.warn("meta lead not saved", change.leadgen_id, e.message);
        after(() => notifyUnusableLead(getAuthStore(), input.name ?? null));
        results.push({ leadgen_id: change.leadgen_id, ok: true, error: e.message });
        continue;
      }
      if (result.created) {
        const form = await formName(lead.form_id ?? change.form_id, token, appSecret);
        if (form) await store.addEvent({ lead_id: result.lead.id, kind: "note", channel: "meta", body: `Lead form: ${form}` });
        await greetNewLead(store, catcherConfig(), result.lead);
        after(() => notifyNewLead(getAuthStore(), result.lead));
      }
      results.push({ leadgen_id: change.leadgen_id, ok: true });
    } catch (e) {
      console.error("meta intake failed", change.leadgen_id, e);
      results.push({ leadgen_id: change.leadgen_id, ok: false, error: (e as Error).message });
    }
  }
  // A non-2xx makes Meta retry; retries are safe because each lead id is stored once.
  const failed = results.some((r) => !r.ok);
  return NextResponse.json({ results }, { status: failed ? 500 : 200 });
}
