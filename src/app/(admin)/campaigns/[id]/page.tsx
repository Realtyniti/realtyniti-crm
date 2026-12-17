import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { getStoreFor } from "@/lib/store";
import { campaignReport, leadVars, renderBody, type Tick } from "@/lib/campaigns";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/lead-display";
import { isReadOnly } from "@/lib/read-only";
import { STATUS_LABEL } from "@/components/badges";
import { CAMPAIGN_STATUS, WhatsAppBubble } from "../bubble";
import { CampaignButtons, ScheduleForm } from "./forms";

/** An ISO time as India-time "YYYY-MM-DDTHH:mm" for a datetime-local field. */
function istLocal(iso: string): string {
  return new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

export const dynamic = "force-dynamic";
// Sending to up to 250 customers one by one takes a while; the action stops itself before this.
export const maxDuration = 300;

const TICK: Record<Tick, { label: string; tone: string }> = {
  not_sent: { label: "Not sent", tone: "text-faint" },
  blocked: { label: "Held back", tone: "text-warm" },
  sending: { label: "Sending", tone: "text-muted" },
  uncertain: { label: "Unconfirmed", tone: "text-warm" },
  sent: { label: "✓ Sent", tone: "text-muted" },
  delivered: { label: "✓✓ Delivered", tone: "text-muted" },
  read: { label: "✓✓ Read", tone: "text-[#2b8fd6] font-semibold" },
  failed: { label: "✗ Failed", tone: "text-hot font-semibold" },
};

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission("campaigns");
  const store = getStoreFor(me);
  const c = await store.getCampaign((await params).id);
  if (!c) notFound();
  const report = await campaignReport(store, c);
  const settings = await store.getWhatsAppSettings();
  const first = report.rows.find((r) => r.lead)?.lead ?? null;
  const n = report.counts;
  const own = report.ownerCopy;
  const ownWentOut = !!own && ["sent", "delivered", "read", "dry_run"].includes(own.status);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/campaigns" className="text-sm text-muted hover:text-ink">
          ← Campaigns
        </Link>
        <h1 className="page-title mt-1">{c.name}</h1>
        <p className="mt-1 text-sm text-muted">
          {c.template_name} · {c.lead_ids.length} customers · {CAMPAIGN_STATUS[c.status]} · created {formatDateTime(c.created_at)}
        </p>
      </div>

      {!settings.outbound_enabled && (
        <p className="rounded-lg bg-warm-soft px-4 py-2 text-sm text-warm">
          WhatsApp sending is switched off in Settings &gt; WhatsApp, so nothing can be sent yet.
        </p>
      )}
      {settings.outbound_enabled && settings.test_mode && (
        <p className="rounded-lg bg-warm-soft px-4 py-2 text-sm text-warm">
          Test mode is on: your copy goes out, but customers only get it if their number is on the test list. The rest are held
          back, and pressing Send again after test mode is off reaches them.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-[minmax(0,360px)_1fr]">
        <WhatsAppBubble image={c.header_image_url} text={renderBody(c.body, leadVars(first))} buttons={c.buttons} footer="Reply STOP to opt out" />
        <section className="panel space-y-4">
          <div>
            <h2 className="eyebrow">1 · Your copy</h2>
            <p className="mt-1 text-sm">
              One copy to {formatPhone(c.owner_phone)}, before any customer.{" "}
              {own ? (
                <>
                  Status: <b>{own.status === "dry_run" ? "dry run" : own.status}</b> ({formatDateTime(own.status_at ?? own.created_at)})
                  {own.error && <span className="text-hot"> · {own.error}</span>}
                </>
              ) : (
                "Not sent yet."
              )}
            </p>
          </div>
          <div>
            <h2 className="eyebrow">2 · Customers</h2>
            <p className="mt-1 text-sm">
              {n.sent + n.delivered + n.read} sent · {n.delivered + n.read} delivered · {n.read} read · {n.failed} failed
              {n.blocked ? ` · ${n.blocked} held back` : ""}
              {n.uncertain ? ` · ${n.uncertain} unconfirmed` : ""} · {n.not_sent} not sent · {n.tapped} tapped a button
            </p>
          </div>
          <CampaignButtons
            id={c.id}
            status={c.status}
            ownWentOut={ownWentOut}
            customers={c.lead_ids.length}
            disabled={isReadOnly() || !settings.outbound_enabled}
          />
          {(c.status === "draft" || c.status === "owner_copy") && (
            <ScheduleForm
              id={c.id}
              scheduledLocal={c.scheduled_at ? istLocal(c.scheduled_at) : null}
              scheduledLabel={c.scheduled_at ? formatDateTime(c.scheduled_at) : null}
              disabled={isReadOnly()}
            />
          )}
        </section>
      </div>

      <section className="panel overflow-x-auto p-0">
        <table className="w-full text-[13px]">
          <thead className="text-left text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Customer</th>
              <th className="px-4 py-2 font-medium">Stage</th>
              <th className="px-4 py-2 font-medium">Delivery</th>
              <th className="px-4 py-2 font-medium">Button tapped</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {report.rows.map((r) => (
              <tr key={r.leadId}>
                <td className="px-4 py-2">
                  {r.lead ? (
                    <Link href={`/leads/${r.lead.id}`} className="hover:underline">
                      {r.lead.name ?? r.lead.phone}
                    </Link>
                  ) : (
                    <span className="text-faint">Lead removed</span>
                  )}
                  {r.lead?.wa_marketing_opt_out_at && <span className="ml-2 rounded bg-hot-soft px-1.5 text-[11px] text-hot">said STOP</span>}
                </td>
                <td className="px-4 py-2 text-muted">{r.lead ? STATUS_LABEL[r.lead.status] : ""}</td>
                <td className="px-4 py-2">
                  <span className={TICK[r.tick].tone}>{TICK[r.tick].label}</span>
                  {r.at && <span className="ml-2 text-faint">{formatDateTime(r.at)}</span>}
                  {r.error && <span className="block text-[12px] text-hot">{r.error}</span>}
                </td>
                <td className="px-4 py-2">{r.taps.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
