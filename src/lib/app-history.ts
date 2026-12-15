import { normalisePhone } from "@/lib/phone";
import type { Store } from "@/lib/store";
import type { AppMessage } from "@/lib/whatsapp";

/**
 * Saves a message from the WhatsApp Business app (old history or an echo) on the buyer's chat.
 * Never creates a lead, never sends anything, never changes the lead's reply window.
 * Returns false when it was already saved (same wamid).
 */
export async function saveAppMessage(store: Store, m: AppMessage): Promise<boolean> {
  const phone = normalisePhone(m.phone) ?? m.phone;
  const lead = await store.findLeadByPhone(phone);
  const row = await store.addWaMessage({
    lead_id: lead?.id ?? null,
    wamid: m.id,
    direction: m.direction,
    phone,
    kind: m.kind,
    body: m.text,
    template_name: null,
    status: m.direction === "in" ? "received" : "sent",
    error: null,
    actor: m.direction === "in" ? "buyer" : "chetan",
    automated: false,
    send_key: null,
    created_at: m.timestamp,
  });
  return !!row;
}
