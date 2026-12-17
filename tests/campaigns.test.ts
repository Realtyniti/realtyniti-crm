import { beforeEach, describe, expect, it } from "vitest";
import { handleInbound, handleReceipt, reportSendProblem, type CatcherConfig } from "@/lib/catcher";
import {
  campaignReport,
  classifyTap,
  createCampaign,
  fallbackTemplates,
  parseMetaTemplates,
  pickRecipients,
  runScheduledCampaigns,
  istLocalToIso,
  sendOwnerCopy,
  sendToCustomers,
  templateFor,
  type TemplateOption,
} from "@/lib/campaigns";
import { captureLead } from "@/lib/leads";
import { MemoryStore } from "@/lib/store/memory";
import { GatedSender } from "@/lib/wa-gate";
import { inboundMessages, templatePayload, type MetaTemplateRef, type SendResult, type WhatsAppSender } from "@/lib/whatsapp";
import type { Lead } from "@/lib/types";

const OWNER = "+919250417750";
const CHETAN = "+919999988888";
const A = "+919811111111";
const B = "+919822222222";
const C = "+919833333333";

/** Stands in for Meta: accepts everything and hands back message ids. */
class FakeMeta implements WhatsAppSender {
  readonly live = true;
  sent: { to: string; t?: MetaTemplateRef; text?: string }[] = [];
  refuse = new Set<string>();
  async sendText(to: string, text: string): Promise<SendResult> {
    this.sent.push({ to, text });
    return { status: "sent", wamid: `wamid.${this.sent.length}` };
  }
  async sendTemplate(to: string, t: MetaTemplateRef): Promise<SendResult> {
    if (this.refuse.has(to)) return { status: "failed", wamid: null, error: "refused" };
    this.sent.push({ to, t });
    return { status: "sent", wamid: `wamid.${this.sent.length}` };
  }
}

const tpl = (name = "rn_followup_warm"): TemplateOption => ({ ...fallbackTemplates("https://crm.test").find((t) => t.name === name)!, status: "APPROVED" });

describe("Cloud API payload for picture templates", () => {
  it("sends the header picture and named body variables", () => {
    const p = templatePayload({ name: "rn_followup_warm", language: "en", params: ["Ravi", "Noida\nExtension"], paramNames: ["name", "area"], headerImage: "https://x/wa/03.jpg" });
    expect(p).toEqual({
      name: "rn_followup_warm",
      language: { code: "en" },
      components: [
        { type: "header", parameters: [{ type: "image", image: { link: "https://x/wa/03.jpg" } }] },
        { type: "body", parameters: [{ type: "text", parameter_name: "name", text: "Ravi" }, { type: "text", parameter_name: "area", text: "Noida Extension" }] },
      ],
    });
  });

  it("keeps numbered templates as before (no header, no names)", () => {
    expect(templatePayload({ name: "x", language: "en", params: ["a"] }).components).toEqual([{ type: "body", parameters: [{ type: "text", text: "a" }] }]);
  });

  it("reads Meta's template list", () => {
    const [t] = parseMetaTemplates(
      [
        {
          name: "rn_tip_area",
          status: "APPROVED",
          category: "MARKETING",
          language: "en",
          parameter_format: "NAMED",
          components: [
            { type: "HEADER", format: "IMAGE" },
            { type: "BODY", text: "Hi {{name}} in {{area}}" },
            { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Compare for me" }] },
          ],
        },
      ],
      "https://crm.test",
    );
    expect(t).toMatchObject({ status: "APPROVED", parameterFormat: "named", paramNames: ["name", "area"], buttons: ["Compare for me"], headerImage: "https://crm.test/wa/06-tip-area.jpg" });
  });

  it("parses a button tap with the message it answers", () => {
    const [m] = inboundMessages({
      entry: [{ changes: [{ field: "messages", value: { messages: [{ id: "in1", from: "919811111111", timestamp: "1700000000", type: "button", button: { text: "Book a visit", payload: "Book a visit" }, context: { id: "wamid.2" } }] } }] }],
    });
    expect(m).toMatchObject({ text: "Book a visit", button: { text: "Book a visit" }, contextWamid: "wamid.2", kind: "text" });
  });

  it("classifies taps", () => {
    expect(classifyTap("Stop promotions")).toBe("stop");
    expect(classifyTap("Not now")).toBe("quiet");
    expect(classifyTap("Thank you!")).toBe("quiet");
    expect(classifyTap("Yes, go ahead")).toBe("continue");
    expect(classifyTap("Send cost sheet")).toBe("callback");
  });
});

describe("campaign flow", () => {
  let store: MemoryStore;
  let meta: FakeMeta;
  let cfg: CatcherConfig;
  let leads: Lead[];

  beforeEach(async () => {
    store = new MemoryStore();
    meta = new FakeMeta();
    const sender = new GatedSender(meta, store, { chetanPhone: CHETAN, ownerPhones: [OWNER], onProblem: (m, p) => reportSendProblem(store, cfg, m, p) });
    cfg = { sender, chetanPhone: CHETAN, openerTemplate: null, alertTemplate: null, canAutomate: async () => false };
    leads = [];
    for (const [phone, name, mm] of [[A, "Ravi Kumar", "Noida Extension"], [B, "Sita", null], [C, "Amit", "Greater Noida"]] as const) {
      const { lead } = await captureLead(store, { source: "meta", phone, name, micro_market: mm });
      leads.push(lead);
    }
  });

  const make = () => createCampaign(store, { name: "Warm Dec", template: tpl(), audience: {}, ownerPhone: OWNER, createdBy: null });

  it("fills each customer's name and area, with a fallback", () => {
    const t = templateFor({ template_name: "rn_followup_warm", template_language: "en", parameter_format: "named", param_names: ["name", "area"], body: tpl().body, header_image_url: "https://p" }, { name: "Sita", area: "your preferred area" });
    expect(t.params).toEqual(["Sita", "your preferred area"]);
    expect(t.preview).toContain("home search in your preferred area");
  });

  it("refuses templates Meta hasn't approved or with blanks it can't fill", async () => {
    await expect(createCampaign(store, { name: "x", template: { ...tpl(), status: "REJECTED" }, audience: {}, ownerPhone: OWNER, createdBy: null })).rejects.toThrow(/approved/);
    await expect(createCampaign(store, { name: "x", template: { ...tpl(), paramNames: ["date"] }, audience: {}, ownerPhone: OWNER, createdBy: null })).rejects.toThrow(/blanks/);
  });

  it("sends nothing while sending is switched off", async () => {
    const c = await make();
    await expect(sendOwnerCopy(store, cfg.sender, c.id, "Chetan")).rejects.toThrow(/switched off/);
    expect(meta.sent).toHaveLength(0);
  });

  it("owner copy first, then customers once each; test mode holds back numbers not on the list", async () => {
    await store.updateWhatsAppSettings({ outbound_enabled: true, test_mode: true, test_numbers: [A] });
    const c = await make();
    expect(c.lead_ids).toHaveLength(3);
    await expect(sendToCustomers(store, cfg.sender, c.id)).rejects.toThrow(/copy first/);

    const own = await sendOwnerCopy(store, cfg.sender, c.id, "Chetan Prakash");
    expect(own.status).toBe("sent");
    expect(meta.sent[0]).toMatchObject({ to: OWNER, t: { name: "rn_followup_warm", params: ["Chetan Ji", "Noida Extension"], headerImage: expect.stringContaining("/wa/03-followup-warm.jpg") } });
    await expect(sendOwnerCopy(store, cfg.sender, c.id, "Chetan")).rejects.toThrow(/already/);

    const s1 = await sendToCustomers(store, cfg.sender, c.id);
    expect(s1).toMatchObject({ sent: 1, blocked: 2 });
    expect((await store.getCampaign(c.id))!.status).toBe("sending");
    expect(meta.sent.map((m) => m.to)).toEqual([OWNER, A]);

    // Test mode off: pressing Send again reaches only the two held back.
    await store.updateWhatsAppSettings({ test_mode: false });
    const s2 = await sendToCustomers(store, cfg.sender, c.id);
    expect(s2).toMatchObject({ sent: 2, already: 1 });
    expect(meta.sent.map((m) => m.to)).toEqual([OWNER, A, B, C]);
    expect((await store.getCampaign(c.id))!.status).toBe("sent");
  });

  it("shows delivery ticks and button taps; a failed campaign message doesn't flag the lead", async () => {
    await store.updateWhatsAppSettings({ outbound_enabled: true, test_mode: false });
    const c = await make();
    await sendOwnerCopy(store, cfg.sender, c.id, null);
    await sendToCustomers(store, cfg.sender, c.id);
    const at = String(Math.floor(Date.now() / 1000));
    await handleReceipt(store, cfg, { wamid: "wamid.2", status: "read", timestamp: new Date().toISOString(), recipient: A, error: null });
    await handleReceipt(store, cfg, { wamid: "wamid.3", status: "delivered", timestamp: new Date().toISOString(), recipient: B, error: null });
    await handleReceipt(store, cfg, { wamid: "wamid.4", status: "failed", timestamp: new Date().toISOString(), recipient: C, error: "131049 · limit" });
    expect((await store.getLead(leads[2].id))!.needs_chetan).toBe(false);

    const [tap] = inboundMessages({
      entry: [{ changes: [{ field: "messages", value: { messages: [{ id: "in1", from: A.slice(1), timestamp: at, type: "button", button: { text: "Plan a visit" }, context: { id: "wamid.2" } }] } }] }],
    });
    await handleInbound(store, cfg, tap);
    const ravi = (await store.getLead(leads[0].id))!;
    expect(ravi.needs_chetan).toBe(true);
    expect(ravi.needs_chetan_reason).toMatch(/Plan a visit/);

    const r = await campaignReport(store, (await store.getCampaign(c.id))!);
    expect(r.ownerCopy?.phone).toBe(OWNER);
    expect(r.rows.map((x) => x.tick)).toEqual(["read", "delivered", "failed"]);
    expect(r.rows[0].taps).toEqual(["Plan a visit"]);
    expect(r.counts).toMatchObject({ read: 1, delivered: 1, failed: 1, tapped: 1 });
  });

  it("STOP (typed or the Stop promotions button) keeps a lead out of every later campaign", async () => {
    await store.updateWhatsAppSettings({ outbound_enabled: true, test_mode: false });
    const at = String(Math.floor(Date.now() / 1000));
    const msgs = inboundMessages({
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                messages: [
                  { id: "in1", from: A.slice(1), timestamp: at, type: "button", button: { text: "Stop promotions" } },
                  { id: "in2", from: B.slice(1), timestamp: at, type: "text", text: { body: "STOP" } },
                ],
              },
            },
          ],
        },
      ],
    });
    for (const m of msgs) await handleInbound(store, cfg, m);
    const a = (await store.getLead(leads[0].id))!;
    expect(a.wa_marketing_opt_out_at).toBeTruthy();
    expect(a.status).not.toBe("lost"); // the button only stops marketing
    expect((await store.getLead(leads[1].id))!.wa_marketing_opt_out_at).toBeTruthy();

    const pick = pickRecipients(await store.listLeads(), {});
    expect(pick.leads.map((l) => l.phone)).toEqual([C]);
    expect(pick.optedOut).toBe(2);

    // Someone who opts out after a campaign was saved is skipped when it's sent.
    const c = await createCampaign(store, { name: "x", template: tpl(), audience: {}, ownerPhone: OWNER, createdBy: null });
    await sendOwnerCopy(store, cfg.sender, c.id, null);
    await store.updateLead(leads[2].id, { wa_marketing_opt_out_at: new Date().toISOString() });
    const s = await sendToCustomers(store, cfg.sender, c.id);
    expect(s).toMatchObject({ sent: 0, skippedOptOut: 1 });
  });

  it("filters by stage, temperature and area", async () => {
    await store.updateLead(leads[0].id, { temperature: "hot" });
    const all = await store.listLeads();
    expect(pickRecipients(all, { temperatures: ["hot"] }).leads.map((l) => l.phone)).toEqual([A]);
    expect(pickRecipients(all, { area: "greater" }).leads.map((l) => l.phone)).toEqual([C]);
    expect(pickRecipients(all, { statuses: ["lost"] }).leads).toHaveLength(0);
  });

  it("stops after 3 refusals in a row", async () => {
    await store.updateWhatsAppSettings({ outbound_enabled: true, test_mode: false });
    const c = await make();
    await sendOwnerCopy(store, cfg.sender, c.id, null);
    meta.refuse = new Set([A, B, C]);
    const s = await sendToCustomers(store, cfg.sender, c.id);
    expect(s.failed).toBe(3);
    expect(s.stoppedEarly).toMatch(/refused 3/);
    expect((await store.getLead(leads[0].id))!.needs_chetan).toBe(false);
  });
});

describe("scheduled campaigns", () => {
  let store: MemoryStore;
  let meta: FakeMeta;
  let sender: GatedSender;
  const approved = (status = "APPROVED") => async () => ({ templates: [{ ...tpl("rn_christmas_2026"), status }], live: true, error: null });
  const at = new Date("2026-12-25T04:30:00Z");

  beforeEach(async () => {
    store = new MemoryStore();
    meta = new FakeMeta();
    sender = new GatedSender(meta, store, { chetanPhone: CHETAN, ownerPhones: [OWNER], onProblem: async () => {} });
    for (const [phone, name] of [[A, "Ravi Kumar"], [B, "Sita"]] as const) await captureLead(store, { source: "meta", phone, name });
    await store.updateWhatsAppSettings({ outbound_enabled: true, test_mode: false });
  });

  const scheduled = async (status = "PENDING") => {
    const c = await createCampaign(store, { name: "Christmas", template: { ...tpl("rn_christmas_2026"), status }, audience: {}, ownerPhone: OWNER, createdBy: null });
    await store.updateCampaignIf(c.id, ["draft"], { scheduled_at: at.toISOString() });
    return c;
  };

  it("reads the India-time field as the right moment", () => {
    expect(istLocalToIso("2026-12-25T10:00")).toBe("2026-12-25T04:30:00.000Z");
    expect(istLocalToIso("25/12/2026")).toBeNull();
  });

  it("can be prepared while Meta is still reviewing, and waits for its time", async () => {
    await scheduled();
    expect(await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T04:05:00Z"), loadTemplates: approved() })).toEqual([]);
    expect(meta.sent).toHaveLength(0);
  });

  it("holds while the template is not approved, then sends owner copy first and everyone once", async () => {
    const c = await scheduled();
    const held = await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T05:05:00Z"), loadTemplates: approved("PENDING") });
    expect(held[0]).toMatchObject({ outcome: "held" });
    expect(meta.sent).toHaveLength(0);

    const ran = await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T06:05:00Z"), loadTemplates: approved() });
    expect(ran[0]).toMatchObject({ outcome: "sent", summary: { sent: 2 } });
    expect(meta.sent.map((m) => m.to)).toEqual([OWNER, A, B]);
    expect((await store.getCampaign(c.id))?.status).toBe("sent");

    expect(await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T07:05:00Z"), loadTemplates: approved() })).toEqual([]);
    expect(meta.sent).toHaveLength(3);
  });

  it("never sends unattended when Meta can't be asked", async () => {
    await scheduled();
    const r = await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T05:05:00Z"), loadTemplates: async () => ({ templates: [], live: false, error: "no network" }) });
    expect(r[0]).toMatchObject({ outcome: "held", reason: "no network" });
    expect(meta.sent).toHaveLength(0);
  });

  it("also reaches leads who arrived after it was saved, once each", async () => {
    await scheduled();
    await captureLead(store, { source: "meta", phone: C, name: "F" });
    await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T05:05:00Z"), loadTemplates: approved() });
    expect(meta.sent.map((m) => m.to)).toEqual([OWNER, A, B, C]);
    expect(meta.sent[3].t?.params).toEqual(["Sir/Madam"]);
  });

  it("skips anyone who said STOP", async () => {
    const lead = (await store.listLeads()).find((l) => l.phone === B)!;
    await scheduled();
    await store.updateLead(lead.id, { wa_marketing_opt_out_at: new Date().toISOString() });
    await runScheduledCampaigns(store, sender, { now: new Date("2026-12-25T05:05:00Z"), loadTemplates: approved() });
    expect(meta.sent.map((m) => m.to)).toEqual([OWNER, A]);
  });
});

describe("customers are addressed with Ji", () => {
  it("adds Ji once, and not to the fallback", async () => {
    const { customerName } = await import("@/lib/templates");
    expect(customerName("Ravi Kumar")).toBe("Ravi Ji");
    expect(customerName("Sharmaji")).toBe("Sharmaji");
    expect(customerName("  ")).toBeNull();
    expect(customerName(null)).toBeNull();
    for (const odd of ["F", "b j singh", "L Haldia v TV Hnjii", "jai mata di", "Om Namo Bhagwate Vasudevay", "nikhil7060", "mdsufyanalam888", "prince_jatav_"]) expect(customerName(odd)).toBeNull();
    expect(customerName("akshay")).toBe("Akshay Ji");
    expect(customerName("राजेन्द्र कुमार")).toBe("राजेन्द्र Ji");
    expect(customerName("𝓜𝓪𝓷𝓪𝓷 Pruthi")).toBe("Manan Ji");
  });
});
