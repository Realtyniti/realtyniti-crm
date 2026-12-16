import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getStoreFor } from "@/lib/store";
import { campaignReport } from "@/lib/campaigns";
import { formatDateTime } from "@/lib/format";
import { CAMPAIGN_STATUS } from "./bubble";

export const dynamic = "force-dynamic";


export default async function CampaignsPage() {
  const me = await requirePermission("campaigns");
  const store = getStoreFor(me);
  const campaigns = await store.listCampaigns();
  const reports = await Promise.all(campaigns.map((c) => campaignReport(store, c)));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Campaigns</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Send an approved WhatsApp picture message to a group of leads. Every campaign first sends one copy to your own
            number, and goes to customers only after that. Leads who said STOP are always left out.
          </p>
        </div>
        <Link href="/campaigns/new" className="btn">
          <Plus className="size-4" /> New campaign
        </Link>
      </div>
      {campaigns.length === 0 && <p className="panel text-sm text-muted">No campaigns yet.</p>}
      {campaigns.map((c, i) => {
        const n = reports[i].counts;
        return (
          <Link key={c.id} href={`/campaigns/${c.id}`} className="panel block hover:border-gold-line">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{c.name}</span>
              <span className="text-xs text-muted">
                {CAMPAIGN_STATUS[c.status]} · {formatDateTime(c.sent_at ?? c.created_at)}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-muted">
              {c.template_name} · {c.lead_ids.length} customers · {n.sent + n.delivered + n.read} sent, {n.delivered + n.read} delivered,{" "}
              {n.read} read, {n.failed} failed, {n.tapped} tapped a button
            </p>
          </Link>
        );
      })}
    </div>
  );
}
