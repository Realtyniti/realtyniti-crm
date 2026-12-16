import { formatDateTime } from "@/lib/format";
import { isReadOnly } from "@/lib/read-only";
import { getStoreFor } from "@/lib/store";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { WhatsAppSettingsForm } from "./form";
import { MetaConnectButton } from "./connect";

export const dynamic = "force-dynamic";

export default async function WhatsAppSettingsPage() {
  const me = await requirePermission("settings.view");
  const editor = can(me.role, "settings");
  const settings = await getStoreFor(me).getWhatsAppSettings();
  const connected = !!process.env.WHATSAPP_PHONE_NUMBER_ID && !!process.env.WHATSAPP_TOKEN && !isReadOnly();
  const facts: [string, string][] = [
    ["Cloud API credentials", connected ? "Set: messages that pass the switches go to Meta" : "Not set: messages are recorded as dry runs"],
    ["Sending", settings.outbound_enabled ? "On" : "Off"],
    ["Automatic messages", settings.automation_enabled ? "On" : "Off"],
    ["Test mode", settings.test_mode ? `On (${settings.test_numbers.length} test number${settings.test_numbers.length === 1 ? "" : "s"})` : "Off"],
  ];

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="page-title">WhatsApp</h1>
        <p className="mt-1 text-sm text-muted">
          Every WhatsApp message passes these switches. They start off, so connecting the number sends nothing until you
          switch sending on. Alerts to your own number are allowed whenever sending is on.
        </p>
      </div>
      <section className="panel">
        <h2 className="eyebrow">Right now</h2>
        <dl className="mt-3 space-y-2 text-[13.5px]">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {settings.updated_at && <p className="mt-3 text-[12px] text-faint">Last changed {formatDateTime(settings.updated_at)}</p>}
      </section>
      <section className="panel">
        <h2 className="eyebrow mb-4">Switches</h2>
        <WhatsAppSettingsForm settings={settings} disabled={isReadOnly() || !editor} />
      </section>
      <section className="panel text-[13px] text-muted">
        <h2 className="eyebrow mb-2 text-ink">Meta connection</h2>
        <p className="mb-3">
          Tells Meta to deliver WhatsApp messages and lead-ad leads to this CRM. Safe to press again. It sends nothing and
          does not change the switches above.
        </p>
        <MetaConnectButton disabled={isReadOnly() || !editor} />
        <p className="mb-3 mt-5">
          After connecting the WhatsApp Business app number: copy its contacts and up to 6 months of chats to Meta&apos;s
          feed. Do this once, within 24 hours of connecting. It sends nothing.
        </p>
        <MetaConnectButton
          disabled={isReadOnly() || !editor}
          endpoints={[["Sync", "/api/admin/whatsapp-sync"]]}
          label="Start chat-history sync"
        />
      </section>
      <section className="panel text-[13px] text-muted">
        <h2 className="eyebrow mb-2 text-ink">What a lead needs before the bot messages it</h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Sending and automatic messages both on (and, in test mode, its number on the list).</li>
          <li>Automatic WhatsApp allowed for that lead. New enquiries (WhatsApp, Facebook/Instagram forms, the website) start allowed; imported and hand-added leads start not allowed. You can switch any lead on or off on its page.</li>
          <li>For follow-ups: the lead was already reached on WhatsApp, and the message template is approved.</li>
        </ol>
      </section>
    </div>
  );
}
