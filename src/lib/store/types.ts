import type { LeadPage, LeadQuery, LeadView } from "../lead-views";
import type { Campaign, NewCampaign, ChannelSpend, Lead, LeadEvent, LeadTouch, MessageTemplate, NewWaMessage, Project, ProjectInput, SiteVisit, VisitSlot, WaMessage, WhatsAppSettings } from "../types";

export type NewLead = Omit<Lead, "id" | "created_at" | "updated_at" | "assigned_to" | "wa_marketing_opt_out_at"> & {
  assigned_to?: string | null;
  wa_marketing_opt_out_at?: string | null;
};
export type LeadPatch = Partial<Omit<Lead, "id" | "created_at" | "updated_at">>;

/** The few requirement fields the dashboard's market brief counts, for every lead. */
export type LeadFacts = Pick<Lead, "property_type" | "budget_min_inr" | "budget_max_inr" | "micro_market" | "status">;

export interface LeadFilter {
  temperature?: Lead["temperature"];
  status?: Lead["status"];
  needsChetan?: boolean;
  /** Only leads assigned to this member (an agent's own leads). */
  assignedTo?: string;
}

/** Everything the app needs from storage. Supabase in production, memory for local demo and tests. */
export interface Store {
  findLeadByPhone(phone: string): Promise<Lead | null>;
  getLead(id: string): Promise<Lead | null>;
  listLeads(filter?: LeadFilter): Promise<Lead[]>;
  /** One page of the Leads screen, filtered and sorted by the database. */
  queryLeads(query: LeadQuery): Promise<LeadPage>;
  /** With assignedTo, counts only that member's leads. */
  countLeads(views: readonly LeadView[], assignedTo?: string): Promise<Record<LeadView, number>>;
  /** When each lead first enquired (earliest touch), which can be earlier than the card's created_at for imports. */
  firstTouchAt(leadIds: string[]): Promise<Record<string, string>>;
  /** Requirement fields of every lead, for the dashboard's market brief. */
  leadFacts(assignedTo?: string): Promise<LeadFacts[]>;
  insertLead(lead: NewLead): Promise<Lead>;
  updateLead(id: string, patch: LeadPatch): Promise<Lead>;

  findTouch(source: LeadTouch["source"], externalId: string): Promise<LeadTouch | null>;
  addTouch(touch: Omit<LeadTouch, "id">): Promise<LeadTouch>;
  listTouches(leadId: string): Promise<LeadTouch[]>;

  addEvent(event: Omit<LeadEvent, "id" | "created_at"> & { created_at?: string }): Promise<LeadEvent>;
  /**
   * Adds the event only if no event with this key exists, in one atomic step (a unique key in the
   * database, not a read-then-insert). Returns null when it already existed, so overlapping runs
   * that both try to add the same flag create exactly one.
   */
  addEventOnce(event: Omit<LeadEvent, "id" | "created_at">, key: string): Promise<LeadEvent | null>;
  listEvents(leadId: string): Promise<LeadEvent[]>;

  listTemplates(): Promise<MessageTemplate[]>;
  getTemplate(key: string): Promise<MessageTemplate | null>;
  upsertTemplate(t: Omit<MessageTemplate, "updated_at">): Promise<MessageTemplate>;

  listSlots(filter?: { from?: string; openOnly?: boolean }): Promise<VisitSlot[]>;
  getSlot(id: string): Promise<VisitSlot | null>;
  insertSlot(slot: Omit<VisitSlot, "id" | "created_at">): Promise<VisitSlot>;
  updateSlot(id: string, patch: Partial<Omit<VisitSlot, "id" | "created_at">>): Promise<VisitSlot>;

  listVisits(filter?: VisitFilter): Promise<SiteVisit[]>;
  /** Moves every lead assigned to one member to another (or to nobody). Returns how many moved. */
  reassignLeads(from: string, to: string | null): Promise<number>;
  insertVisit(visit: Omit<SiteVisit, "id" | "created_at" | "reminder_evening_sent_at" | "reminder_2h_sent_at">): Promise<SiteVisit>;
  updateVisit(id: string, patch: Partial<Omit<SiteVisit, "id" | "created_at">>): Promise<SiteVisit>;

  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | null>;
  insertProject(p: ProjectInput): Promise<Project>;
  updateProject(id: string, patch: Partial<ProjectInput>): Promise<Project>;

  listSpend(): Promise<ChannelSpend[]>;
  upsertSpend(s: ChannelSpend): Promise<ChannelSpend>;

  /** WhatsApp message log. addWaMessage returns null when the wamid or send_key is already stored (duplicate). */
  addWaMessage(m: NewWaMessage): Promise<WaMessage | null>;
  findWaMessage(by: { wamid?: string; sendKey?: string }): Promise<WaMessage | null>;
  updateWaMessage(id: string, patch: Partial<Pick<WaMessage, "status" | "error" | "wamid" | "lead_id">>): Promise<WaMessage>;
  /**
   * Changes a message only if its status is still one of `from` (an atomic compare-and-set).
   * Returns null when another request changed it first, so a repeated webhook or an overlapping
   * cron run cannot act on the same change twice.
   */
  updateWaMessageIf(id: string, from: WaMessage["status"][], patch: Partial<Pick<WaMessage, "status" | "error" | "wamid">>): Promise<WaMessage | null>;
  /** Outgoing messages still marked "sending" that were reserved before `before` (the send never finished). */
  listStuckSending(before: string): Promise<WaMessage[]>;
  listWaMessages(leadId: string): Promise<WaMessage[]>;
  /** Lead ids (of those given) that have at least one outbound WhatsApp message Meta accepted (sent, delivered or read). */
  leadsContactedOnWhatsApp(leadIds: string[]): Promise<Set<string>>;

  /** Every message of a campaign: the owner copy, each customer's message, and button taps on them. */
  listCampaignMessages(campaignId: string): Promise<WaMessage[]>;

  /** WhatsApp marketing campaigns, newest first. */
  listCampaigns(): Promise<Campaign[]>;
  getCampaign(id: string): Promise<Campaign | null>;
  insertCampaign(c: NewCampaign): Promise<Campaign>;
  /** Changes a campaign only if its status is still one of `from` (compare-and-set); null when it had moved on. */
  updateCampaignIf(id: string, from: Campaign["status"][], patch: Partial<Pick<Campaign, "status" | "sent_at" | "scheduled_at" | "lead_ids">>): Promise<Campaign | null>;

  getWhatsAppSettings(): Promise<WhatsAppSettings>;
  updateWhatsAppSettings(patch: Partial<Omit<WhatsAppSettings, "updated_at">>): Promise<WhatsAppSettings>;
}

export interface VisitFilter {
  leadId?: string;
  leadIds?: string[];
  slotId?: string;
  slotIds?: string[];
  status?: SiteVisit["status"];
}
