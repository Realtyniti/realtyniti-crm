import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { getStoreFor } from "@/lib/store";
import { leadVars, loadTemplateOptions, MAX_RECIPIENTS, pickRecipients, renderBody, usableVars, type TemplateOption } from "@/lib/campaigns";
import { audienceFromForm, STATUSES, TEMPERATURES } from "@/lib/campaign-form";
import { ownerCopyPhone } from "@/lib/catcher-config";
import { SOURCE_LABEL, STATUS_LABEL } from "@/components/badges";
import { LEAD_SOURCES } from "@/lib/types";
import { WhatsAppBubble } from "../bubble";
import { formatPhone } from "@/lib/lead-display";
import { CreateCampaignForm } from "./form";

export const dynamic = "force-dynamic";

const STATUS_HINT: Record<string, string> = { APPROVED: "approved", NOT_CHECKED: "approval not checked", PENDING: "in review", REJECTED: "rejected", PAUSED: "paused", DISABLED: "disabled" };

function sendable(t: TemplateOption) {
  // "In review" can be picked so a campaign can be prepared and scheduled before Meta approves it.
  return (t.status === "APPROVED" || t.status === "PENDING" || t.status === "NOT_CHECKED") && usableVars(t);
}

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission("campaigns");
  const store = getStoreFor(me);
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v ? [v] : []) params.append(k, x);

  const { templates, live, error } = await loadTemplateOptions();
  const options = templates.filter((t) => t.category === "MARKETING" || t.hasImageHeader).sort((a, b) => a.name.localeCompare(b.name));
  const chosenKey = params.get("template") ?? "";
  const template = options.find((t) => `${t.name}|${t.language}` === chosenKey) ?? null;
  const audience = audienceFromForm(params);
  // By default, nobody closed as lost or converted.
  if (!params.has("picked")) audience.statuses = ["new", "qualifying", "qualified", "site_visit"];
  const pick = pickRecipients(await store.listLeads(), audience);
  const sample = pick.leads[0] ?? null;
  const checked = (k: string, v: string, list: readonly string[] | undefined) => (list ?? []).includes(v);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/campaigns" className="text-sm text-muted hover:text-ink">
          ← Campaigns
        </Link>
        <h1 className="page-title mt-1">New campaign</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Choose the message and who gets it, check the preview, then save. Nothing is sent until you press the send buttons on the next screen.
        </p>
      </div>

      {/* Step 1: filters. A plain GET form, so the preview below always matches what's chosen. */}
      <form method="get" className="panel space-y-4">
        <input type="hidden" name="picked" value="1" />
        <div>
          <label htmlFor="template" className="label">
            Message (Meta template)
          </label>
          <select id="template" name="template" defaultValue={chosenKey} className="input">
            <option value="">Choose…</option>
            {options.map((t) => (
              <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`} disabled={!sendable(t)}>
                {t.name} ({STATUS_HINT[t.status] ?? t.status.toLowerCase()}
                {usableVars(t) ? "" : ", has blanks the CRM can't fill"})
              </option>
            ))}
          </select>
          <p className="mt-1 text-[12px] text-faint">
            {live ? "Live from your WhatsApp account. Only approved templates can be picked." : error}
          </p>
        </div>
        <fieldset>
          <legend className="label">Lead stage</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {STATUSES.map((s) => (
              <label key={s} className="flex items-center gap-1.5">
                <input type="checkbox" name="status" value={s} defaultChecked={checked("status", s, audience.statuses)} /> {STATUS_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Temperature (none ticked = any)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {TEMPERATURES.map((t) => (
              <label key={t} className="flex items-center gap-1.5 capitalize">
                <input type="checkbox" name="temperature" value={t} defaultChecked={checked("temperature", t, audience.temperatures)} /> {t}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Came from (none ticked = any)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {LEAD_SOURCES.map((s) => (
              <label key={s} className="flex items-center gap-1.5">
                <input type="checkbox" name="source" value={s} defaultChecked={checked("source", s, audience.sources)} /> {SOURCE_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="area" className="label">
              Area contains (optional)
            </label>
            <input id="area" name="area" defaultValue={audience.area ?? ""} className="input" placeholder="e.g. Noida Extension" />
          </div>
          <div>
            <label htmlFor="brand" className="label">
              Brand (optional)
            </label>
            <select id="brand" name="brand" defaultValue={audience.brand ?? ""} className="input">
              <option value="">Any</option>
              <option value="Realtyniti">RealtyNiti</option>
              <option value="Tathya Homes">Tathya Homes</option>
            </select>
          </div>
        </div>
        <button className="btn-ghost">Update preview</button>
      </form>

      {/* Step 2: preview and save. */}
      <section className="panel space-y-4">
        <h2 className="eyebrow">Preview</h2>
        <p className="text-sm">
          <b>{pick.leads.length}</b> customer{pick.leads.length === 1 ? "" : "s"} will get it
          {pick.optedOut ? `, ${pick.optedOut} left out because they said STOP` : ""}
          {pick.overLimit ? `. ${pick.overLimit} more match, but Meta allows ${MAX_RECIPIENTS} a day for now, so only the oldest ${MAX_RECIPIENTS} are included` : ""}.
          One copy goes to your number {formatPhone(ownerCopyPhone())} first.
        </p>
        {template ? (
          <div className="grid gap-4 md:grid-cols-[minmax(0,360px)_1fr]">
            <WhatsAppBubble
              image={template.hasImageHeader ? template.headerImage : null}
              text={renderBody(template.body, leadVars(sample))}
              buttons={template.buttons}
              footer="Reply STOP to opt out"
            />
            <div className="min-w-0 text-[13px]">
              <p className="mb-2 text-muted">
                Shown as {sample?.name ? `${sample.name} would see it` : "a customer would see it"}. Each customer sees their own first name
                {template.paramNames.some((n) => n === "area" || n === "2") ? " and area" : ""}.
                {template.hasImageHeader && !template.headerImage && " This template needs a picture the CRM doesn't have, so it can't be sent."}
              </p>
              <ul className="max-h-64 divide-y divide-line overflow-auto rounded-lg border border-line">
                {pick.leads.map((l) => (
                  <li key={l.id} className="flex justify-between gap-2 px-3 py-1.5">
                    <span className="truncate">{l.name ?? "No name"}</span>
                    <span className="flex-none text-muted">
                      {STATUS_LABEL[l.status]} · {l.micro_market ?? "-"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">Choose a message above and press Update preview.</p>
        )}
        {template && pick.leads.length > 0 && <CreateCampaignForm params={params.toString()} defaultName={template.name} />}
      </section>
    </div>
  );
}
