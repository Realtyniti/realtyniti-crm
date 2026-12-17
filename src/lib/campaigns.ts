import { GRAPH_API } from "./intake/meta";
import type { Store } from "./store/types";
import type { Campaign, CampaignAudience, Lead, NewCampaign, WaMessage } from "./types";
import type { MetaTemplateRef, SendResult, WhatsAppSender } from "./whatsapp";
import { customerName } from "./templates";

/*
 * WhatsApp marketing campaigns. Bro picks an approved Meta picture template and a group of CRM
 * leads, sees a preview, then:
 *  1. ONE copy goes to the owner's number first, so he sees exactly what customers will get;
 *  2. only after that copy went out can the campaign go to the customers.
 * Every message passes the same send gate as everything else (sending switch, test mode), each
 * customer has a fixed send key (campaign:<id>:<lead>), so pressing Send again never sends twice,
 * and a lead who said STOP is never included.
 */

/** Meta's limit for an unverified business: 250 different customers in 24 hours. */
export const MAX_RECIPIENTS = 250;

/** Body variables a campaign can fill in from the lead card. */
export const SUPPORTED_VARS = ["name", "area"] as const;

/** One template that can be sent, as Meta has it (or as submitted, when Meta can't be asked). */
export interface TemplateOption {
  name: string;
  language: string;
  category: string;
  /** Meta's review status (APPROVED, PENDING, REJECTED...), or "NOT_CHECKED" when Meta couldn't be asked. */
  status: string;
  parameterFormat: "named" | "positional";
  body: string;
  buttons: string[];
  /** Body variables in order of appearance: "name", "area" (named) or "1", "2" (positional). */
  paramNames: string[];
  hasImageHeader: boolean;
  /** Public link to the header picture this CRM serves for the template, when it has one. */
  headerImage: string | null;
}

/**
 * The pictures approved by Bro on 16 Dec 2026 (marketing/templates-v2), served from /wa/ so Meta
 * can download them when sending. The picture in a template header can be changed per send; these
 * are the same ones submitted with the templates.
 */
export const TEMPLATE_IMAGES: Record<string, string> = {
  rn_new_enquiry: "01-new-enquiry.jpg",
  rn_followup_hot: "02-followup-hot.jpg",
  rn_followup_warm: "03-followup-warm.jpg",
  rn_followup_cold: "04-followup-cold.jpg",
  rn_tip_papers: "05-tip-papers.jpg",
  rn_tip_area: "06-tip-area.jpg",
  rn_tip_costs: "07-tip-costs.jpg",
  rn_weekend_visit: "08-weekend-visit.jpg",
  rn_new_year_2027: "09-new-year.jpg",
  rn_christmas_2026: "10-christmas.jpg",
};

/** The picture templates as submitted to Meta on 16 Dec 2026, used when Meta can't be asked. */
const SUBMITTED: { name: string; body: string; buttons: string[] }[] = [
  { name: "rn_new_enquiry", body: "Hi {{name}}, thanks for your enquiry with RealtyNiti! 👋\nI'm Aisha. To share homes that truly fit you, may I ask a few quick questions?", buttons: ["Yes, go ahead", "Call me instead"] },
  { name: "rn_followup_hot", body: "Hi {{name}}, Aisha from RealtyNiti here.\nShall we fix a time for you to see the homes we discussed?", buttons: ["Book a visit", "Call me"] },
  { name: "rn_followup_warm", body: "Hi {{name}}, any new thoughts on your home search in {{area}}?\nI can share a few options that match what you told us.", buttons: ["Show options", "Plan a visit"] },
  { name: "rn_followup_cold", body: "Hi {{name}}, a quick hello from RealtyNiti. 🏡\nIf you're still exploring homes in {{area}}, I'm here whenever you'd like an update.", buttons: ["Send updates", "Not now"] },
  { name: "rn_tip_papers", body: "Buying a home? 🏡 Check these 3 papers before you pay any token.\nNeed help checking a project? Our team will guide you, free.", buttons: ["Help me check", "Not now"] },
  { name: "rn_tip_area", body: "Carpet, built-up or super area? 📐\nThe number on the brochure isn't always the space you live in. Want us to compare a project for you?", buttons: ["Compare for me", "Not now"] },
  { name: "rn_tip_costs", body: "The price is only part of the story. 💡\nPlan for these costs before you book, so there are no surprises later. Ask us for a full cost sheet of any project.", buttons: ["Send cost sheet", "Not now"] },
  { name: "rn_weekend_visit", body: "Hi {{name}}, free this weekend? 🚗\nWe can line up 2 to 3 homes that match what you're looking for, with a team member to guide you.", buttons: ["Book a visit", "Next weekend"] },
  { name: "rn_christmas_2026", body: "Hi {{name}}, wishing you and your family a very Merry Christmas! 🎄 May this season fill your home with warmth and joy.\n— Team RealtyNiti", buttons: ["Thank you!"] },
  { name: "rn_new_year_2027", body: "Hi {{name}}, wishing you and your family a happy and prosperous 2027! 🎉\n— Team RealtyNiti", buttons: ["Thank you!"] },
];

export function appBaseUrl(): string {
  return (process.env.APP_URL || "https://realtyniti-crm.vercel.app").replace(/\/$/, "");
}

export function templateImageUrl(name: string, base = appBaseUrl()): string | null {
  const file = TEMPLATE_IMAGES[name];
  return file ? `${base}/wa/${file}` : null;
}

/** The variables in a template body, in order of first appearance. */
export function bodyVariables(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** Whether every variable in the template can be filled from a lead card. */
export function usableVars(t: Pick<TemplateOption, "paramNames" | "parameterFormat">): boolean {
  if (t.parameterFormat === "positional") return t.paramNames.every((n) => n === "1" || n === "2");
  return t.paramNames.every((n) => (SUPPORTED_VARS as readonly string[]).includes(n));
}

export function fallbackTemplates(base = appBaseUrl()): TemplateOption[] {
  return SUBMITTED.map((t) => ({
    name: t.name,
    language: "en",
    category: "MARKETING",
    status: "NOT_CHECKED",
    parameterFormat: "named",
    body: t.body,
    buttons: t.buttons,
    paramNames: bodyVariables(t.body),
    hasImageHeader: true,
    headerImage: templateImageUrl(t.name, base),
  }));
}

type MetaComponent = { type: string; format?: string; text?: string; buttons?: { type: string; text: string }[] };
type MetaTemplate = { name: string; status: string; category: string; language: string; parameter_format?: string; components?: MetaComponent[] };

/** Turns Meta's template list into options. Exported for tests. */
export function parseMetaTemplates(data: MetaTemplate[], base = appBaseUrl()): TemplateOption[] {
  return data.map((t) => {
    const header = t.components?.find((c) => c.type === "HEADER");
    const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
    const buttons = (t.components?.find((c) => c.type === "BUTTONS")?.buttons ?? []).map((b) => b.text);
    const paramNames = bodyVariables(body);
    const positional = t.parameter_format ? t.parameter_format.toUpperCase() === "POSITIONAL" : paramNames.every((n) => /^\d+$/.test(n));
    return {
      name: t.name,
      language: t.language,
      category: t.category,
      status: t.status,
      parameterFormat: positional ? "positional" : "named",
      body,
      buttons,
      paramNames,
      hasImageHeader: header?.format === "IMAGE",
      headerImage: header?.format === "IMAGE" ? templateImageUrl(t.name, base) : null,
    };
  });
}

/**
 * The templates on the WhatsApp account, live from Meta, with their review status. When Meta can't
 * be asked (no credentials, or no network), the submitted list is shown as "not checked": a template
 * Meta hasn't approved is refused on the owner copy, before any customer.
 */
export async function loadTemplateOptions(): Promise<{ templates: TemplateOption[]; live: boolean; error: string | null }> {
  const waba = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const token = process.env.WHATSAPP_TOKEN;
  if (!waba || !token) return { templates: fallbackTemplates(), live: false, error: "WhatsApp is not connected, so Meta's approval wasn't checked." };
  try {
    const url = `${GRAPH_API}/${waba}/message_templates?fields=name,status,category,language,parameter_format,components&limit=200`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) throw new Error(`Meta answered ${res.status}`);
    const json = (await res.json()) as { data?: MetaTemplate[] };
    return { templates: parseMetaTemplates(json.data ?? []), live: true, error: null };
  } catch (e) {
    return { templates: fallbackTemplates(), live: false, error: `Couldn't ask Meta for the templates (${(e as Error).message}).` };
  }
}

/** What a template's variables become for one lead. */
export function leadVars(lead: Pick<Lead, "name" | "micro_market"> | null, fallbackName = "Sir/Madam"): Record<string, string> {
  return { name: customerName(lead?.name) ?? fallbackName, area: lead?.micro_market?.trim() || "your preferred area" };
}

/** Named variables keep their names; numbered ones map {{1}} to the name and {{2}} to the area. */
const POSITIONAL: Record<string, string> = { "1": "name", "2": "area" };

export function renderBody(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => vars[POSITIONAL[k] ?? k] ?? vars[k] ?? "");
}

/** The Cloud API template for one recipient. */
export function templateFor(c: Pick<Campaign, "template_name" | "template_language" | "parameter_format" | "param_names" | "body" | "header_image_url">, vars: Record<string, string>): MetaTemplateRef {
  const params = c.param_names.map((n) => vars[POSITIONAL[n] ?? n] ?? "");
  return {
    name: c.template_name,
    language: c.template_language,
    params,
    ...(c.parameter_format === "named" ? { paramNames: c.param_names } : {}),
    headerImage: c.header_image_url,
    preview: `${c.header_image_url ? "[picture] " : ""}${renderBody(c.body, vars)}`,
  };
}

/** The leads a campaign would go to: matching the filters, not opted out, one per phone, at most MAX_RECIPIENTS. */
export function pickRecipients(leads: Lead[], a: CampaignAudience): { leads: Lead[]; optedOut: number; overLimit: number } {
  const area = a.area?.trim().toLowerCase();
  const brand = a.brand?.trim().toLowerCase();
  const matching = leads.filter(
    (l) =>
      (!a.statuses?.length || a.statuses.includes(l.status)) &&
      (!a.temperatures?.length || (l.temperature !== null && a.temperatures.includes(l.temperature))) &&
      (!a.sources?.length || a.sources.includes(l.first_source)) &&
      (!area || (l.micro_market ?? "").toLowerCase().includes(area)) &&
      (!brand || (l.brand ?? "").toLowerCase() === brand),
  );
  const optedOut = matching.filter((l) => l.wa_marketing_opt_out_at).length;
  const seen = new Set<string>();
  const ok = matching
    .filter((l) => !l.wa_marketing_opt_out_at)
    .sort((x, y) => x.created_at.localeCompare(y.created_at))
    .filter((l) => (seen.has(l.phone) ? false : (seen.add(l.phone), true)));
  return { leads: ok.slice(0, MAX_RECIPIENTS), optedOut, overLimit: Math.max(0, ok.length - MAX_RECIPIENTS) };
}

export class CampaignError extends Error {}

export async function createCampaign(
  store: Store,
  input: { name: string; template: TemplateOption; audience: CampaignAudience; ownerPhone: string; createdBy: string | null },
): Promise<Campaign> {
  const t = input.template;
  // "In review" is allowed so a campaign can be prepared and scheduled ahead: the scheduler only sends
  // once Meta shows it approved, and Meta itself refuses an unapproved template on a manual send.
  if (!["APPROVED", "PENDING", "NOT_CHECKED"].includes(t.status)) throw new CampaignError(`Meta hasn't approved "${t.name}" (${t.status.toLowerCase()}).`);
  if (!usableVars(t)) throw new CampaignError(`"${t.name}" has blanks the CRM can't fill (${t.paramNames.join(", ")}).`);
  if (t.hasImageHeader && !t.headerImage) throw new CampaignError(`"${t.name}" needs a picture, and the CRM has none for it.`);
  const { leads } = pickRecipients(await store.listLeads(), input.audience);
  if (!leads.length) throw new CampaignError("No leads match these filters (leads who said STOP are always left out).");
  const row: NewCampaign = {
    name: input.name.trim() || t.name,
    template_name: t.name,
    template_language: t.language,
    parameter_format: t.parameterFormat,
    param_names: t.paramNames,
    body: t.body,
    buttons: t.buttons,
    header_image_url: t.hasImageHeader ? t.headerImage : null,
    audience: input.audience,
    lead_ids: leads.map((l) => l.id),
    owner_phone: input.ownerPhone,
    created_by: input.createdBy,
  };
  return store.insertCampaign(row);
}

const WENT_OUT = new Set<WaMessage["status"]>(["sent", "delivered", "read", "dry_run"]);

/** Step 1: one copy to the owner's number. The customers can't be sent to until this has gone out. */
export async function sendOwnerCopy(store: Store, sender: WhatsAppSender, campaignId: string, ownerName: string | null): Promise<SendResult> {
  const c = await store.getCampaign(campaignId);
  if (!c) throw new CampaignError("Campaign not found.");
  if (c.status === "cancelled") throw new CampaignError("This campaign was cancelled.");
  const settings = await store.getWhatsAppSettings();
  if (!settings.outbound_enabled) throw new CampaignError("WhatsApp sending is switched off, so nothing can be sent. Switch it on in Settings > WhatsApp first.");
  // A fresh key per attempt, so a copy that was refused can be tried again (a sent one is never repeated here: the button goes).
  const earlier = (await store.listCampaignMessages(c.id)).filter((m) => m.direction === "out" && m.phone === c.owner_phone);
  if (earlier.some((m) => WENT_OUT.has(m.status) || m.status === "sending")) throw new CampaignError("Your copy has already been sent.");
  const firstLead = c.lead_ids.length ? await store.getLead(c.lead_ids[0]) : null;
  const vars = { ...leadVars(firstLead), name: customerName(ownerName) ?? "there" };
  const r = await sender.sendTemplate(c.owner_phone, templateFor(c, vars), {
    automated: false,
    actor: "chetan",
    sendKey: `campaign:${c.id}:owner:${earlier.length + 1}`,
    campaignId: c.id,
  });
  if (r.status === "sent" || r.status === "dry_run") await store.updateCampaignIf(c.id, ["draft"], { status: "owner_copy" });
  return r;
}

export interface SendSummary {
  sent: number;
  /** Already sent earlier (pressing Send again). */
  already: number;
  blocked: number;
  failed: number;
  skippedOptOut: number;
  /** Stopped early (time limit, or too many refusals in a row); pressing Send again continues. */
  stoppedEarly: string | null;
}

/**
 * Step 2: the customers. Each gets the message at most once (fixed send key), so this can be run
 * again to continue after an interruption, or to reach numbers test mode held back.
 */
export async function sendToCustomers(
  store: Store,
  sender: WhatsAppSender,
  campaignId: string,
  opts: { budgetMs?: number; now?: () => number } = {},
): Promise<SendSummary> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? 240_000);
  const c = await store.getCampaign(campaignId);
  if (!c) throw new CampaignError("Campaign not found.");
  if (c.status === "draft") throw new CampaignError("Send your own copy first and check it on your phone.");
  if (c.status === "cancelled") throw new CampaignError("This campaign was cancelled.");
  const settings = await store.getWhatsAppSettings();
  if (!settings.outbound_enabled) throw new CampaignError("WhatsApp sending is switched off, so nothing can be sent.");
  await store.updateCampaignIf(c.id, ["owner_copy", "sent"], { status: "sending" });

  const s: SendSummary = { sent: 0, already: 0, blocked: 0, failed: 0, skippedOptOut: 0, stoppedEarly: null };
  let refusedInARow = 0;
  for (const leadId of c.lead_ids) {
    if (now() > deadline) {
      s.stoppedEarly = "Time limit reached. Press Send again to continue; nobody gets it twice.";
      return s;
    }
    const lead = await store.getLead(leadId);
    if (!lead) continue;
    if (lead.wa_marketing_opt_out_at) {
      s.skippedOptOut++;
      continue;
    }
    const r = await sender.sendTemplate(lead.phone, templateFor(c, leadVars(lead)), {
      leadId: lead.id,
      automated: false,
      actor: "chetan",
      sendKey: `campaign:${c.id}:${lead.id}`,
      campaignId: c.id,
    });
    if (r.duplicate) s.already++;
    else if (r.status === "blocked") s.blocked++;
    else if (r.status === "failed" || r.status === "uncertain") s.failed++;
    else s.sent++;
    refusedInARow = !r.duplicate && r.status === "failed" ? refusedInARow + 1 : 0;
    if (refusedInARow >= 3) {
      s.stoppedEarly = "WhatsApp refused 3 messages in a row, so sending stopped. Check the reason below before trying again.";
      return s;
    }
  }
  // Anyone held back by the switches (test mode) is still to be reached, so the campaign stays "partly sent".
  if (!s.blocked) await store.updateCampaignIf(c.id, ["sending"], { status: "sent", sent_at: new Date().toISOString() });
  return s;
}

export type Tick = "not_sent" | "blocked" | "sending" | "sent" | "delivered" | "read" | "failed" | "uncertain";

export interface RecipientRow {
  lead: Pick<Lead, "id" | "name" | "phone" | "status" | "temperature" | "micro_market" | "wa_marketing_opt_out_at"> | null;
  leadId: string;
  tick: Tick;
  error: string | null;
  at: string | null;
  /** The buttons the customer tapped on this campaign, in order. */
  taps: string[];
}

export interface CampaignReport {
  ownerCopy: WaMessage | null;
  rows: RecipientRow[];
  counts: Record<Tick, number> & { tapped: number };
}

const TICK_RANK: Record<string, number> = { blocked: 1, dry_run: 2, sending: 2, uncertain: 2, sent: 3, delivered: 4, read: 5, failed: 6 };

/** Per-customer delivery ticks and button taps for the campaign screen. */
export async function campaignReport(store: Store, c: Campaign): Promise<CampaignReport> {
  const msgs = await store.listCampaignMessages(c.id);
  const owner = msgs.filter((m) => m.direction === "out" && m.phone === c.owner_phone && !m.lead_id);
  const ownerCopy = owner.length ? owner[owner.length - 1] : null;
  const byLead = new Map<string, WaMessage>();
  const taps = new Map<string, string[]>();
  for (const m of msgs) {
    if (!m.lead_id) continue;
    if (m.direction === "in") {
      taps.set(m.lead_id, [...(taps.get(m.lead_id) ?? []), m.body]);
      continue;
    }
    const prev = byLead.get(m.lead_id);
    if (!prev || (TICK_RANK[m.status] ?? 0) >= (TICK_RANK[prev.status] ?? 0)) byLead.set(m.lead_id, m);
  }
  const leads = await Promise.all(c.lead_ids.map((id) => store.getLead(id)));
  const counts = { not_sent: 0, blocked: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, uncertain: 0, tapped: 0 };
  const rows: RecipientRow[] = c.lead_ids.map((id, i) => {
    const m = byLead.get(id);
    const tick: Tick = !m ? "not_sent" : m.status === "dry_run" ? "sent" : (m.status as Tick);
    counts[tick in counts ? tick : "not_sent"]++;
    const t = taps.get(id) ?? [];
    if (t.length) counts.tapped++;
    const l = leads[i];
    return {
      lead: l && { id: l.id, name: l.name, phone: l.phone, status: l.status, temperature: l.temperature, micro_market: l.micro_market, wa_marketing_opt_out_at: l.wa_marketing_opt_out_at ?? null },
      leadId: id,
      tick,
      error: m?.error ?? null,
      at: m ? (m.status_at ?? m.created_at) : null,
      taps: t,
    };
  });
  return { ownerCopy, rows, counts };
}

/* ---------- Button taps and STOP ---------- */

export type TapKind = "stop" | "quiet" | "continue" | "callback";

/**
 * What a quick-reply button means. "Stop promotions" (Meta's opt-out button) opts the buyer out of
 * marketing. "Not now", "Thank you!" and the like are noted only. "Yes, go ahead" continues the
 * questions. Anything else ("Book a visit", "Call me", "Send cost sheet"...) asks for a person.
 */
export function classifyTap(text: string): TapKind {
  const t = text.trim().toLowerCase().replace(/[!.]+$/, "");
  if (/^(stop|stop promotions|unsubscribe|stop messages)$/.test(t)) return "stop";
  if (/^(not now|thank you|thanks|next weekend|i'm coming|i am coming|no thanks)$/.test(t)) return "quiet";
  if (/^(yes, go ahead|yes go ahead)$/.test(t)) return "continue";
  return "callback";
}

/* ---------- Scheduled campaigns ---------- */

export interface ScheduledRun {
  campaignId: string;
  name: string;
  /** sent: went to the customers (see summary). held: not sent this hour, see reason. */
  outcome: "sent" | "held";
  reason: string | null;
  summary: SendSummary | null;
}

/**
 * Sends the campaigns whose time has come, from the hourly job, so a campaign can go out with
 * nobody at a computer. A campaign is only sent when Meta shows its template APPROVED right now
 * (a "not checked" template is never sent unattended). Owner copy first, then the customers, with
 * the same fixed send keys as the buttons, so a run that stops halfway continues next hour and
 * nobody gets it twice.
 */
export async function runScheduledCampaigns(
  store: Store,
  sender: WhatsAppSender,
  opts: { now?: Date; loadTemplates?: typeof loadTemplateOptions; budgetMs?: number } = {},
): Promise<ScheduledRun[]> {
  const now = opts.now ?? new Date();
  const due = (await store.listCampaigns()).filter(
    (c) => c.scheduled_at && new Date(c.scheduled_at).getTime() <= now.getTime() && ["draft", "owner_copy", "sending"].includes(c.status),
  );
  if (!due.length) return [];
  const settings = await store.getWhatsAppSettings();
  const { templates, live, error } = await (opts.loadTemplates ?? loadTemplateOptions)();
  const out: ScheduledRun[] = [];
  for (const c of due) {
    const held = (reason: string) => out.push({ campaignId: c.id, name: c.name, outcome: "held", reason, summary: null });
    if (!settings.outbound_enabled) {
      held("WhatsApp sending is switched off.");
      continue;
    }
    if (!live) {
      held(error ?? "Couldn't ask Meta whether the template is approved.");
      continue;
    }
    const t = templates.find((x) => x.name === c.template_name && x.language === c.template_language);
    if (t?.status !== "APPROVED") {
      held(`Meta hasn't approved "${c.template_name}" (${(t?.status ?? "not found").toLowerCase()}).`);
      continue;
    }
    try {
      // Leads who came in after the campaign was saved and match its filters are added (17 Dec:
      // Bro asked that the Christmas greeting also reach new enquiries). Opt-outs stay out.
      const fresh = pickRecipients(await store.listLeads(), c.audience).leads.map((l) => l.id).filter((id) => !c.lead_ids.includes(id));
      if (fresh.length) await store.updateCampaignIf(c.id, ["draft", "owner_copy", "sending"], { lead_ids: [...c.lead_ids, ...fresh] });
      if (c.status === "draft") {
        const r = await sendOwnerCopy(store, sender, c.id, null);
        if (r.status !== "sent" && r.status !== "dry_run") {
          held(`Owner copy not sent: ${r.error ?? r.status}`);
          continue;
        }
      }
      const summary = await sendToCustomers(store, sender, c.id, { budgetMs: opts.budgetMs ?? 200_000 });
      out.push({ campaignId: c.id, name: c.name, outcome: "sent", reason: summary.stoppedEarly, summary });
    } catch (e) {
      if (!(e instanceof CampaignError)) throw e;
      held(e.message);
    }
  }
  return out;
}

/** "2026-12-25T10:00" typed in India time (a datetime-local field) as an ISO time, or null. */
export function istLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
