"use client";

import { useActionState } from "react";
import { createCampaignAction } from "@/app/campaign-actions";
import type { ActionState } from "@/app/actions";

/** Saves the campaign with the filters from the preview link. Nothing is sent here. */
export function CreateCampaignForm({ params, defaultName }: { params: string; defaultName: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(createCampaignAction, {});
  const entries = [...new URLSearchParams(params).entries()];
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
      {entries.map(([k, v], i) => (
        <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
      ))}
      <div className="min-w-[220px] flex-1">
        <label htmlFor="name" className="label">
          Campaign name (for you)
        </label>
        <input id="name" name="name" defaultValue={defaultName} className="input" maxLength={80} />
      </div>
      <button className="btn" disabled={pending}>
        {pending ? "Saving…" : "Save campaign"}
      </button>
      {state.error && <p className="w-full text-sm text-hot">{state.error}</p>}
    </form>
  );
}
