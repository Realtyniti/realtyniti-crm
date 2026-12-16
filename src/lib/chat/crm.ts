import { addFlagOnce } from "../catcher";
import { captureLead, updateRequirement } from "../leads";
import { checkMoney } from "../price-guard";
import type { Store } from "../store/types";
import type { Lead, Requirement } from "../types";
import type { BrainReply, ChatMessage } from "./brain";

/*
 * Saves a website chat to the CRM. Nothing is stored until the visitor shares a mobile number;
 * from then on the chat is a lead card (source "website", brand Tathya Homes) with the whole
 * conversation on its timeline, filled-in requirement fields, and a "Needs a personal reply"
 * flag when the visitor asks for a person or about prices.
 */

export interface ChatCrmDeps {
  /** A new lead arrived from the chat (push alert to the team). */
  notifyNew?: (lead: Lead) => void | Promise<unknown>;
  /** The visitor asked for a person (push alert to the team). */
  notifyHandoff?: (lead: Lead) => void | Promise<unknown>;
  /** The visitor's personal site-visit booking link, when bookings are set up. */
  bookingUrl?: (leadId: string) => string | null;
  now?: Date;
}

export interface ChatSaveResult {
  leadId: string | null;
  created: boolean;
  bookingUrl: string | null;
}

export const CHAT_BRAND = "Tathya Homes";


export function transcript(messages: ChatMessage[]): string {
  return messages.map((m) => `${m.role === "visitor" ? "Visitor" : "Assistant"}: ${m.text}`).join("\n");
}

async function hasOpenSlot(store: Store, now: Date): Promise<boolean> {
  const from = new Date(now.getTime() + 2 * 3600_000).toISOString();
  return (await store.listSlots({ from, openOnly: true })).length > 0;
}

export async function saveChatTurn(
  store: Store,
  input: { sid: string; messages: ChatMessage[]; reply: BrainReply; brand?: string },
  deps: ChatCrmDeps = {},
): Promise<ChatSaveResult> {
  const { sid, messages, reply } = input;
  const f = reply.facts;
  if (!f.phone) return { leadId: null, created: false, bookingUrl: null };
  const now = deps.now ?? new Date();
  const externalId = `chat:${sid}`;
  const last = messages[messages.length - 1];

  let lead: Lead | null = null;
  let created = false;
  let firstSave = false;
  const touch = await store.findTouch("website", externalId);
  if (touch) lead = await store.getLead(touch.lead_id);

  if (!lead) {
    const r = await captureLead(
      store,
      {
        source: "website",
        phone: f.phone,
        name: f.name,
        brand: input.brand ?? CHAT_BRAND,
        external_id: externalId,
        raw: { channel: "website_chat", sid },
        received_at: now.toISOString(),
        live_enquiry: true,
      },
      now,
    );
    lead = r.lead;
    created = r.created;
    firstSave = true;
    await store.addEvent({
      lead_id: lead.id,
      kind: "message_in",
      channel: "website",
      body: `Website chat (assistant, ${reply.mode === "ai" ? "AI" : "no-AI mode"}):\n${transcript([...messages, { role: "bot", text: reply.text }])}`,
    });
    if (created) await deps.notifyNew?.(lead);
  } else {
    await store.addEvent({ lead_id: lead.id, kind: "message_in", channel: "website", body: last.text });
    await store.addEvent({ lead_id: lead.id, kind: "message_out", channel: "website", body: `[website assistant] ${reply.text}` });
  }

  // Fill what the card does not know yet; a known answer is never overwritten.
  const changes: Partial<Requirement> & { name?: string | null } = {};
  if (!lead.name && f.name) changes.name = f.name;
  if (lead.budget_min_inr == null && lead.budget_max_inr == null && (f.budget_min_inr != null || f.budget_max_inr != null)) {
    changes.budget_min_inr = f.budget_min_inr;
    changes.budget_max_inr = f.budget_max_inr;
  }
  if (!lead.purpose && f.purpose) changes.purpose = f.purpose;
  if (!lead.property_type && f.property_type) changes.property_type = f.property_type;
  if (!lead.micro_market && f.micro_market) changes.micro_market = f.micro_market;
  const visitNew = f.wants_visit && !lead.agreed_site_visit;
  if (visitNew) changes.agreed_site_visit = true;
  if (Object.keys(changes).length) lead = await updateRequirement(store, lead.id, changes, now);
  if (f.project && !lead.interest_level) lead = await store.updateLead(lead.id, { interest_level: `Asked about ${f.project}` });

  // Money: Chetan replies personally (the CRM's standing rule).
  const moneyNow = firstSave ? f.money_question : checkMoney(last.text, { incoming: true }).mentionsMoney;
  if (moneyNow) {
    const matched = checkMoney(last.text, { incoming: true }).matched;
    const reason = `Website chat: asked about ${matched.length ? matched.join(", ") : "price"}`;
    if (!lead.needs_chetan) lead = await store.updateLead(lead.id, { needs_chetan: true, needs_chetan_reason: reason });
    await addFlagOnce(store, lead.id, `${reason}. The assistant gave no figures; reply personally.`);
  }

  // Handoff: once per chat.
  if (f.handoff) {
    const first = await store.addEventOnce(
      { lead_id: lead.id, kind: "flag", channel: "website", body: "Website chat: the visitor asked to talk to a person. Please call them." },
      `chat-handoff:${sid}`,
    );
    if (first) {
      lead = await store.updateLead(lead.id, { needs_chetan: true, needs_chetan_reason: "Website chat: wants a call from the team" });
      await deps.notifyHandoff?.(lead);
    }
  }

  let bookingUrl: string | null = null;
  if (visitNew && deps.bookingUrl && (await hasOpenSlot(store, now))) bookingUrl = deps.bookingUrl(lead.id);
  return { leadId: lead.id, created, bookingUrl };
}
