"use client";

import { useState } from "react";

type Step = { step: string; ok: boolean; detail: string };

/** One button that (re)connects Meta's webhooks to the CRM. It never sends a message. */
export function MetaConnectButton({
  disabled,
  endpoints = [
    ["WhatsApp", "/api/admin/whatsapp-connect"],
    ["Lead ads", "/api/admin/meta-connect"],
  ],
  label = "Connect Meta webhooks",
}: {
  disabled?: boolean;
  endpoints?: [string, string][];
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<{ ok: boolean; text: string }[]>([]);

  async function run() {
    setBusy(true);
    const out: { ok: boolean; text: string }[] = [];
    for (const [name, url] of endpoints) {
      try {
        const res = await fetch(url, { method: "POST" });
        const body = (await res.json().catch(() => ({}))) as { error?: string; steps?: Step[]; results?: Record<string, Step[]> };
        const steps = body.steps ?? Object.values(body.results ?? {}).flat();
        if (body.error) out.push({ ok: false, text: `${name}: ${body.error}` });
        for (const s of steps) out.push({ ok: s.ok, text: `${name}: ${s.step}${s.ok ? "" : `: ${s.detail}`}` });
        if (!body.error && !steps.length) out.push({ ok: res.ok, text: `${name}: ${res.ok ? "done" : `failed (${res.status})`}` });
      } catch (e) {
        out.push({ ok: false, text: `${name}: ${(e as Error).message}` });
      }
    }
    setLines(out);
    setBusy(false);
  }

  return (
    <div className="space-y-3">
      <button type="button" className="btn" onClick={run} disabled={disabled || busy}>
        {busy ? "Working…" : label}
      </button>
      {lines.length > 0 && (
        <ul className="space-y-1 text-[13px]">
          {lines.map((l, i) => (
            <li key={i} className={l.ok ? "text-ink" : "text-red-600"}>
              {l.ok ? "✓" : "✗"} {l.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
