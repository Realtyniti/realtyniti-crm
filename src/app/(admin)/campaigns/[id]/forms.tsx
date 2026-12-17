"use client";

import { useActionState } from "react";
import { cancelCampaignAction, scheduleCampaignAction, sendCustomersAction, sendOwnerCopyAction } from "@/app/campaign-actions";
import type { ActionState } from "@/app/actions";
import type { CampaignStatus } from "@/lib/types";

function Result({ state }: { state: ActionState }) {
  if (state.ok) return <p className="text-sm text-good">{state.ok}</p>;
  if (state.error) return <p className="text-sm text-hot">{state.error}</p>;
  return null;
}

export function CampaignButtons(props: { id: string; status: CampaignStatus; ownWentOut: boolean; customers: number; disabled: boolean }) {
  const [own, ownAction, ownPending] = useActionState<ActionState, FormData>(sendOwnerCopyAction, {});
  const [cust, custAction, custPending] = useActionState<ActionState, FormData>(sendCustomersAction, {});
  const [cancel, cancelAction, cancelPending] = useActionState<ActionState, FormData>(cancelCampaignAction, {});
  if (props.status === "cancelled") return <p className="text-sm text-muted">Cancelled. Nothing more will be sent.</p>;
  const busy = ownPending || custPending || cancelPending;
  return (
    <div className="space-y-3 border-t border-line pt-4">
      {!props.ownWentOut && (
        <form action={ownAction} className="space-y-2">
          <input type="hidden" name="id" value={props.id} />
          <button className="btn" disabled={props.disabled || busy}>
            {ownPending ? "Sending your copy…" : "Send my copy first"}
          </button>
          <Result state={own} />
        </form>
      )}
      {props.ownWentOut && (
        <form action={custAction} className="space-y-2">
          <input type="hidden" name="id" value={props.id} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirm" className="mt-1" required />
            <span>I got my copy on WhatsApp and it looks right.</span>
          </label>
          <button className="btn-wa" disabled={props.disabled || busy}>
            {custPending
              ? "Sending… keep this page open"
              : props.status === "owner_copy"
                ? `Send to ${props.customers} customers`
                : "Send to anyone not reached yet"}
          </button>
          <p className="text-[12px] text-faint">Nobody gets it twice, however often this is pressed.</p>
          <Result state={cust} />
        </form>
      )}
      {(props.status === "draft" || props.status === "owner_copy") && (
        <form action={cancelAction}>
          <input type="hidden" name="id" value={props.id} />
          <button className="text-sm text-muted underline hover:text-hot" disabled={busy}>
            {cancelPending ? "Cancelling…" : "Cancel this campaign"}
          </button>
          <Result state={cancel} />
        </form>
      )}
    </div>
  );
}

/** "Send at": the hourly job sends the campaign by itself, owner copy first, once Meta has approved it. */
export function ScheduleForm(props: { id: string; scheduledLocal: string | null; scheduledLabel: string | null; disabled: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(scheduleCampaignAction, {});
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <h2 className="eyebrow">Or send it automatically</h2>
      {props.scheduledLabel && (
        <p className="text-sm">
          Scheduled for <b>{props.scheduledLabel}</b> (India time). The CRM sends your copy, then the customers, in the hour after
          that, and only if Meta has approved the template.
        </p>
      )}
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={props.id} />
        <label className="text-sm">
          <span className="block text-muted">Send at (India time)</span>
          <input type="datetime-local" name="at" defaultValue={props.scheduledLocal ?? ""} className="input" required />
        </label>
        <button className="btn" disabled={props.disabled || pending}>
          {pending ? "Saving…" : props.scheduledLabel ? "Change time" : "Schedule"}
        </button>
      </form>
      {props.scheduledLabel && (
        <form action={action}>
          <input type="hidden" name="id" value={props.id} />
          <input type="hidden" name="clear" value="1" />
          <button className="text-sm text-muted underline hover:text-hot" disabled={props.disabled || pending}>
            Remove the schedule
          </button>
        </form>
      )}
      <Result state={state} />
    </div>
  );
}
