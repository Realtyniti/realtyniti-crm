import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SAFE_WHATSAPP_SETTINGS, type Campaign, type NewCampaign, type ChannelSpend, type Lead, type LeadEvent, type LeadTouch, type MessageTemplate, type NewWaMessage, type Project, type ProjectInput, type SiteVisit, type VisitSlot, type WaMessage, type WhatsAppSettings } from "../types";
import { cleanSearch, viewWindow, type LeadQuery, type LeadView } from "../lead-views";
import type { LeadFacts, LeadFilter, LeadPatch, NewLead, Store, VisitFilter } from "./types";

/** Server-only store backed by Supabase, using the service role key. */
export class SupabaseStore implements Store {
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  }

  async findLeadByPhone(phone: string) {
    return one<Lead>(await this.db.from("leads").select("*").eq("phone", phone).maybeSingle());
  }

  async getLead(id: string) {
    return one<Lead>(await this.db.from("leads").select("*").eq("id", id).maybeSingle());
  }

  async listLeads(filter: LeadFilter = {}) {
    let q = this.db.from("leads").select("*").order("created_at", { ascending: false }).limit(500);
    if (filter.temperature) q = q.eq("temperature", filter.temperature);
    if (filter.status) q = q.eq("status", filter.status);
    if (filter.needsChetan !== undefined) q = q.eq("needs_chetan", filter.needsChetan);
    if (filter.assignedTo) q = q.eq("assigned_to", filter.assignedTo);
    return many<Lead>(await q);
  }

  async queryLeads(query: LeadQuery) {
    const size = query.pageSize ?? 25;
    const page = Math.max(1, query.page ?? 1);
    let q = applyView(this.db.from("leads").select("*", { count: "exact" }), query.view);
    if (query.source) q = q.eq("first_source", query.source);
    if (query.status) q = q.eq("status", query.status);
    if (query.assignee === "none") q = q.is("assigned_to", null);
    else if (query.assignee) q = q.eq("assigned_to", query.assignee);
    if (query.budget === "known") q = q.or("budget_min_inr.not.is.null,budget_max_inr.not.is.null");
    if (query.budget === "unknown") q = q.is("budget_min_inr", null).is("budget_max_inr", null);
    const text = cleanSearch(query.q);
    if (text) {
      const digits = text.replace(/\D/g, "");
      q = q.or(digits.length >= 3 ? `name.ilike.%${text}%,phone.ilike.%${digits}%` : `name.ilike.%${text}%`);
    }
    if (query.sort !== "recent") q = q.order("next_follow_up_at", { ascending: true, nullsFirst: false });
    q = q.order("created_at", { ascending: false }).range((page - 1) * size, page * size - 1);
    const { data, error, count } = await q;
    if (error) throw new Error(error.message);
    return { rows: (data ?? []) as Lead[], total: count ?? 0 };
  }

  async countLeads(views: readonly LeadView[], assignedTo?: string) {
    const counts = await Promise.all(
      views.map(async (v) => {
        let base = this.db.from("leads").select("id", { count: "exact", head: true });
        if (assignedTo) base = base.eq("assigned_to", assignedTo);
        const { count, error } = await applyView(base, v);
        if (error) throw new Error(error.message);
        return [v, count ?? 0] as const;
      }),
    );
    return Object.fromEntries(counts) as Record<LeadView, number>;
  }

  async leadFacts(assignedTo?: string) {
    let q = this.db.from("leads").select("property_type, budget_min_inr, budget_max_inr, micro_market, status");
    if (assignedTo) q = q.eq("assigned_to", assignedTo);
    return many<LeadFacts>(await q);
  }

  async firstTouchAt(leadIds: string[]) {
    if (leadIds.length === 0) return {};
    const rows = many<{ lead_id: string; received_at: string }>(
      await this.db.from("lead_touches").select("lead_id, received_at").in("lead_id", leadIds).order("received_at"),
    );
    const out: Record<string, string> = {};
    for (const r of rows) out[r.lead_id] ??= r.received_at;
    return out;
  }

  async insertLead(lead: NewLead) {
    return must<Lead>(await this.db.from("leads").insert(lead).select().single());
  }

  async updateLead(id: string, patch: LeadPatch) {
    return must<Lead>(await this.db.from("leads").update(patch).eq("id", id).select().single());
  }

  async findTouch(source: LeadTouch["source"], externalId: string) {
    return one<LeadTouch>(
      await this.db.from("lead_touches").select("*").eq("source", source).eq("external_id", externalId).maybeSingle(),
    );
  }

  async addTouch(touch: Omit<LeadTouch, "id">) {
    return must<LeadTouch>(await this.db.from("lead_touches").insert(touch).select().single());
  }

  async listTouches(leadId: string) {
    return many<LeadTouch>(
      await this.db.from("lead_touches").select("*").eq("lead_id", leadId).order("received_at"),
    );
  }

  async addEvent(event: Omit<LeadEvent, "id" | "created_at"> & { created_at?: string }) {
    return must<LeadEvent>(await this.db.from("lead_events").insert(event).select().single());
  }

  async addEventOnce(event: Omit<LeadEvent, "id" | "created_at">, key: string) {
    // dedupe_key is unique: Postgres accepts one insert per key and rejects the rest (23505).
    const { data, error } = await this.db.from("lead_events").insert({ ...event, dedupe_key: key }).select().single();
    if (error?.code === "23505") return null;
    if (error) throw new Error(error.message);
    return data as LeadEvent;
  }

  async listEvents(leadId: string) {
    return many<LeadEvent>(await this.db.from("lead_events").select("*").eq("lead_id", leadId).order("created_at"));
  }

  async listTemplates() {
    return many<MessageTemplate>(await this.db.from("message_templates").select("*").order("key"));
  }

  async getTemplate(key: string) {
    return one<MessageTemplate>(await this.db.from("message_templates").select("*").eq("key", key).maybeSingle());
  }

  async upsertTemplate(t: Omit<MessageTemplate, "updated_at">) {
    return must<MessageTemplate>(await this.db.from("message_templates").upsert(t).select().single());
  }

  async listSlots(filter: { from?: string; openOnly?: boolean } = {}) {
    let q = this.db.from("visit_slots").select("*").order("starts_at").limit(500);
    if (filter.from) q = q.gte("starts_at", filter.from);
    if (filter.openOnly) q = q.eq("is_open", true);
    return many<VisitSlot>(await q);
  }

  async getSlot(id: string) {
    return one<VisitSlot>(await this.db.from("visit_slots").select("*").eq("id", id).maybeSingle());
  }

  async insertSlot(slot: Omit<VisitSlot, "id" | "created_at">) {
    return must<VisitSlot>(await this.db.from("visit_slots").insert(slot).select().single());
  }

  async updateSlot(id: string, patch: Partial<Omit<VisitSlot, "id" | "created_at">>) {
    return must<VisitSlot>(await this.db.from("visit_slots").update(patch).eq("id", id).select().single());
  }

  async reassignLeads(from: string, to: string | null) {
    const rows = many<{ id: string }>(
      await this.db.from("leads").update({ assigned_to: to }).eq("assigned_to", from).select("id"),
    );
    return rows.length;
  }

  async listVisits(filter: VisitFilter = {}) {
    let q = this.db.from("site_visits").select("*").order("created_at").limit(1000);
    if (filter.leadId) q = q.eq("lead_id", filter.leadId);
    if (filter.leadIds) q = q.in("lead_id", filter.leadIds);
    if (filter.slotId) q = q.eq("slot_id", filter.slotId);
    if (filter.slotIds) q = q.in("slot_id", filter.slotIds);
    if (filter.status) q = q.eq("status", filter.status);
    return many<SiteVisit>(await q);
  }

  async insertVisit(visit: Omit<SiteVisit, "id" | "created_at" | "reminder_evening_sent_at" | "reminder_2h_sent_at">) {
    return must<SiteVisit>(await this.db.from("site_visits").insert(visit).select().single());
  }

  async updateVisit(id: string, patch: Partial<Omit<SiteVisit, "id" | "created_at">>) {
    return must<SiteVisit>(await this.db.from("site_visits").update(patch).eq("id", id).select().single());
  }

  async listProjects() {
    return many<Project>(await this.db.from("projects").select("*").order("name"));
  }

  async getProject(id: string) {
    return one<Project>(await this.db.from("projects").select("*").eq("id", id).maybeSingle());
  }

  async insertProject(p: ProjectInput) {
    return must<Project>(await this.db.from("projects").insert(p).select().single());
  }

  async updateProject(id: string, patch: Partial<ProjectInput>) {
    return must<Project>(await this.db.from("projects").update(patch).eq("id", id).select().single());
  }

  async listSpend() {
    return many<ChannelSpend>(await this.db.from("channel_spend").select("source, month, amount_inr").order("month", { ascending: false }));
  }

  async upsertSpend(s: ChannelSpend) {
    return must<ChannelSpend>(
      await this.db.from("channel_spend").upsert({ ...s, updated_at: new Date().toISOString() }).select("source, month, amount_inr").single(),
    );
  }
  async addWaMessage(m: NewWaMessage) {
    const { data, error } = await this.db.from("wa_messages").insert(m).select().single();
    // 23505 = unique violation on wamid or send_key: the same message arrived (or was submitted) twice.
    if (error?.code === "23505") return null;
    if (error) throw new Error(error.message);
    return data as WaMessage;
  }

  async findWaMessage(by: { wamid?: string; sendKey?: string }) {
    if (!by.wamid && !by.sendKey) return null;
    let q = this.db.from("wa_messages").select("*");
    q = by.wamid ? q.eq("wamid", by.wamid) : q.eq("send_key", by.sendKey!);
    return one<WaMessage>(await q.maybeSingle());
  }

  async updateWaMessage(id: string, patch: Partial<Pick<WaMessage, "status" | "error" | "wamid" | "lead_id">>) {
    return must<WaMessage>(
      await this.db.from("wa_messages").update({ ...patch, status_at: new Date().toISOString() }).eq("id", id).select().single(),
    );
  }

  async updateWaMessageIf(id: string, from: WaMessage["status"][], patch: Partial<Pick<WaMessage, "status" | "error" | "wamid">>) {
    // One UPDATE ... WHERE id = $1 AND status IN (...): Postgres applies it atomically, so only one caller wins.
    return one<WaMessage>(
      await this.db
        .from("wa_messages")
        .update({ ...patch, status_at: new Date().toISOString() })
        .eq("id", id)
        .in("status", from)
        .select()
        .maybeSingle(),
    );
  }

  async listStuckSending(before: string) {
    return many<WaMessage>(await this.db.from("wa_messages").select("*").eq("status", "sending").lt("created_at", before).limit(200));
  }

  async listWaMessages(leadId: string) {
    return many<WaMessage>(await this.db.from("wa_messages").select("*").eq("lead_id", leadId).order("created_at").limit(500));
  }

  async leadsContactedOnWhatsApp(leadIds: string[]) {
    if (!leadIds.length) return new Set<string>();
    const rows = many<{ lead_id: string }>(
      await this.db
        .from("wa_messages")
        .select("lead_id")
        .eq("direction", "out")
        .in("status", ["sent", "delivered", "read"])
        .in("lead_id", leadIds),
    );
    return new Set(rows.map((r) => r.lead_id));
  }

  async listCampaignMessages(campaignId: string) {
    return many<WaMessage>(await this.db.from("wa_messages").select("*").eq("campaign_id", campaignId).order("created_at").limit(2000));
  }

  async listCampaigns() {
    return many<Campaign>(await this.db.from("campaigns").select("*").order("created_at", { ascending: false }).limit(200));
  }

  async getCampaign(id: string) {
    return one<Campaign>(await this.db.from("campaigns").select("*").eq("id", id).maybeSingle());
  }

  async insertCampaign(c: NewCampaign) {
    return must<Campaign>(await this.db.from("campaigns").insert(c).select().single());
  }

  async updateCampaignIf(id: string, from: Campaign["status"][], patch: Partial<Pick<Campaign, "status" | "sent_at" | "scheduled_at" | "lead_ids">>) {
    return one<Campaign>(await this.db.from("campaigns").update(patch).eq("id", id).in("status", from).select().maybeSingle());
  }

  async getWhatsAppSettings() {
    const row = one<WhatsAppSettings>(await this.db.from("whatsapp_settings").select("*").eq("id", true).maybeSingle());
    // No row (migration not run yet) means the safe defaults: nothing leaves.
    return row ? { ...SAFE_WHATSAPP_SETTINGS, ...row } : { ...SAFE_WHATSAPP_SETTINGS };
  }

  async updateWhatsAppSettings(patch: Partial<Omit<WhatsAppSettings, "updated_at">>) {
    const row = must<WhatsAppSettings>(
      await this.db
        .from("whatsapp_settings")
        .upsert({ id: true, ...patch, updated_at: new Date().toISOString() })
        .select()
        .single(),
    );
    return { ...SAFE_WHATSAPP_SETTINGS, ...row };
  }

}

// The query builder's generic type is unwieldy; these are the filter methods the views use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Filterable = any;

/** Mirrors matchesView() in lead-views.ts as database filters. */
function applyView(q: Filterable, view: LeadView): Filterable {
  const { start, end } = viewWindow();
  const open = () => q.not("status", "in", "(converted,lost)");
  switch (view) {
    case "all":
      return q;
    case "open":
      return open();
    case "new":
      return q.eq("status", "new");
    case "hot":
    case "warm":
    case "cold":
      return open().eq("temperature", view);
    case "due":
      return open().gte("next_follow_up_at", start).lte("next_follow_up_at", end);
    case "overdue":
      return open().lt("next_follow_up_at", start);
    case "chetan":
      return open().eq("needs_chetan", true);
    case "lost":
      return q.eq("status", "lost");
  }
}

type Result<T> = { data: T | null; error: { message: string } | null };

function one<T>({ data, error }: Result<T>): T | null {
  if (error) throw new Error(error.message);
  return data;
}

function must<T>(r: Result<T>): T {
  const row = one(r);
  if (!row) throw new Error("No row returned");
  return row;
}

function many<T>({ data, error }: Result<T[]>): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}
