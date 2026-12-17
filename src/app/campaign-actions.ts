"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actor, PermissionError } from "@/lib/auth/session";
import { getStoreFor } from "@/lib/store";
import { isReadOnly, ReadOnlyError } from "@/lib/read-only";
import { catcherConfig, ownerCopyPhone } from "@/lib/catcher-config";
import { CampaignError, createCampaign, istLocalToIso, loadTemplateOptions, sendOwnerCopy, sendToCustomers } from "@/lib/campaigns";
import { audienceFromForm } from "@/lib/campaign-form";
import type { ActionState } from "@/app/actions";

async function guarded(fn: () => Promise<ActionState>): Promise<ActionState> {
  try {
    if (isReadOnly()) throw new ReadOnlyError();
    return await fn();
  } catch (e) {
    if (e instanceof CampaignError || e instanceof PermissionError || e instanceof ReadOnlyError) return { error: e.message };
    throw e;
  }
}

/** Saves the campaign with its recipient list fixed. Nothing is sent. */
export async function createCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id: string | null = null;
  const res = await guarded(async () => {
    const me = await actor("campaigns");
    const store = getStoreFor(me);
    const name = String(fd.get("template") ?? "");
    const { templates } = await loadTemplateOptions();
    const template = templates.find((t) => `${t.name}|${t.language}` === name);
    if (!template) throw new CampaignError("Pick a template.");
    const c = await createCampaign(store, {
      name: String(fd.get("name") ?? ""),
      template,
      audience: audienceFromForm(fd),
      ownerPhone: ownerCopyPhone(),
      createdBy: me.id,
    });
    id = c.id;
    return {};
  });
  if (id) redirect(`/campaigns/${id}`);
  return res;
}

/** Step 1: one copy to the owner's number. */
export async function sendOwnerCopyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return guarded(async () => {
    const me = await actor("campaigns");
    const id = String(fd.get("id") ?? "");
    const r = await sendOwnerCopy(getStoreFor(me), catcherConfig().sender, id, me.name);
    revalidatePath(`/campaigns/${id}`);
    if (r.status === "sent") return { ok: "Your copy was sent. Check it on your phone, then send it to the customers." };
    if (r.status === "dry_run") return { ok: "Recorded as a dry run (WhatsApp isn't connected here)." };
    return { error: `Your copy was not sent: ${r.error ?? r.status}` };
  });
}

/** Step 2: the customers. Safe to press again: nobody gets it twice. */
export async function sendCustomersAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return guarded(async () => {
    const me = await actor("campaigns");
    const id = String(fd.get("id") ?? "");
    if (fd.get("confirm") !== "on") throw new CampaignError("Tick the box to confirm you checked your copy.");
    const s = await sendToCustomers(getStoreFor(me), catcherConfig().sender, id);
    revalidatePath(`/campaigns/${id}`);
    const parts = [
      `${s.sent} sent`,
      s.already && `${s.already} already had it`,
      s.blocked && `${s.blocked} held back by the WhatsApp switches`,
      s.failed && `${s.failed} refused or unconfirmed`,
      s.skippedOptOut && `${s.skippedOptOut} said STOP`,
    ].filter(Boolean);
    return s.stoppedEarly ? { error: `${parts.join(", ")}. ${s.stoppedEarly}` } : { ok: `${parts.join(", ")}.` };
  });
}

export async function cancelCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return guarded(async () => {
    const me = await actor("campaigns");
    const id = String(fd.get("id") ?? "");
    const c = await getStoreFor(me).updateCampaignIf(id, ["draft", "owner_copy"], { status: "cancelled" });
    if (!c) throw new CampaignError("Only a campaign that hasn't gone to customers can be cancelled.");
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/campaigns");
    return { ok: "Cancelled. Nothing more will be sent." };
  });
}

/** Sets (or clears) the time the CRM sends the campaign by itself. */
export async function scheduleCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return guarded(async () => {
    const me = await actor("campaigns");
    const id = String(fd.get("id") ?? "");
    const clear = fd.get("clear") === "1";
    const at = clear ? null : istLocalToIso(String(fd.get("at") ?? ""));
    if (!clear && !at) throw new CampaignError("Pick a date and time.");
    if (at && new Date(at).getTime() < Date.now() - 60_000) throw new CampaignError("That time has already passed.");
    const c = await getStoreFor(me).updateCampaignIf(id, ["draft", "owner_copy"], { scheduled_at: at });
    if (!c) throw new CampaignError("Only a campaign that hasn't gone to customers can be scheduled.");
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/campaigns");
    return { ok: at ? "Scheduled. The CRM sends it by itself within the hour after that time, once Meta has approved the template." : "Schedule removed." };
  });
}
