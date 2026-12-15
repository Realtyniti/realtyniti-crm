import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { leadgenChanges, metaLeadToInput, metaPageFor, verifyMetaSignature } from "@/lib/intake/meta";

describe("Meta intake", () => {
  it("verifies the webhook signature", () => {
    const body = '{"entry":[]}';
    const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "secret")).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, null, "secret")).toBe(false);
  });

  it("extracts leadgen ids", () => {
    const body = { entry: [{ changes: [{ field: "leadgen", value: { leadgen_id: "123", form_id: "9" } }, { field: "feed" }] }] };
    expect(leadgenChanges(body).map((c) => c.leadgen_id)).toEqual(["123"]);
  });

  it("maps form answers onto the card", () => {
    const input = metaLeadToInput({
      id: "lg_1",
      created_time: "2026-10-26T10:00:00+0000",
      field_data: [
        { name: "full_name", values: ["Ravi Kumar"] },
        { name: "phone_number", values: ["+919876543210"] },
        { name: "what_is_your_budget?", values: ["50-60 lakh"] },
        { name: "preferred_location", values: ["Yamuna Expressway"] },
        { name: "property_type", values: ["3 BHK"] },
        { name: "when_do_you_plan_to_buy?", values: ["within 3 months"] },
      ],
    });
    expect(input).toMatchObject({
      source: "meta",
      phone: "+919876543210",
      name: "Ravi Kumar",
      budget_min_inr: 5_000_000,
      budget_max_inr: 6_000_000,
      micro_market: "Yamuna Expressway",
      property_type: "3BHK",
      timeline_months: 3,
      external_id: "lg_1",
    });
  });

  it("picks the brand and token for each Facebook Page", () => {
    const env = {
      META_PAGE_BRANDS: "111=Tathya Homes, 222=Realtyniti",
      META_PAGE_ACCESS_TOKEN: "default-token",
      META_PAGE_ACCESS_TOKEN_222: "realtyniti-token",
    };
    expect(metaPageFor("111", env)).toEqual({ brand: "Tathya Homes", token: "default-token" });
    expect(metaPageFor("222", env)).toEqual({ brand: "Realtyniti", token: "realtyniti-token" });
    expect(metaPageFor("999", env)).toEqual({ brand: null, token: "default-token" });
    expect(metaPageFor(undefined, {})).toEqual({ brand: null, token: null });
  });
});

describe("appsecret_proof", () => {
  it("is the HMAC-SHA256 of the token keyed by the app secret", async () => {
    const { appsecretProof } = await import("@/lib/intake/meta");
    expect(appsecretProof("tok", "sec")).toBe(createHmac("sha256", "sec").update("tok").digest("hex"));
    expect(appsecretProof("tok", null)).toBeNull();
  });
});

describe("Grand Estate form answers", () => {
  const lead = (fields: Record<string, string>) => ({
    id: "1",
    field_data: Object.entries({ full_name: "Asha Rao", phone_number: "+919812345678", ...fields }).map(([name, v]) => ({ name, values: [v] })),
  });

  it("reads Meta's slug answers", () => {
    const i = metaLeadToInput(
      lead({
        "which_home_are_you_looking_for?": "3bhk_(₹65l+)",
        "when_do_you_plan_to_buy?": "within_3_months",
        "would_you_like_a_site_visit?": "yes,_this_week",
      }),
      "Tathya Homes",
    );
    expect(i).toMatchObject({ property_type: "3BHK", timeline_months: 3, agreed_site_visit: true, budget_min_inr: 6_500_000, brand: "Tathya Homes" });
  });

  it("prefers the budget question and reads day-based timelines", () => {
    const i = metaLeadToInput(
      lead({
        "what_is_your_property_budget?": "₹45–55_lakh",
        "which_configuration_are_you_interested_in?": "both",
        "when_are_you_planning_to_buy?": "within_30_days",
        "would_you_like_to_schedule_a_site_visit?": "need_more_details_first",
      }),
    );
    expect(i).toMatchObject({ budget_min_inr: 4_500_000, budget_max_inr: 5_500_000, property_type: null, timeline_months: 1, agreed_site_visit: false });
  });
});

describe("WhatsApp webhook connect", () => {
  it("subscribes the app, then the WhatsApp account when known", async () => {
    const { connectWhatsAppWebhook, WHATSAPP_WEBHOOK_FIELDS } = await import("@/lib/intake/meta");
    const calls: { url: string; body: string }[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response('{"success":true}', { status: 200 });
    }) as typeof fetch;
    try {
      const steps = await connectWhatsAppWebhook({
        appId: "app1", appSecret: "sec", callbackUrl: "https://x/api/whatsapp", verifyToken: "vt", wabaId: "waba1", token: "tok",
      });
      expect(steps.map((s) => s.ok)).toEqual([true, true]);
      expect(calls[0].url).toContain("/app1/subscriptions");
      const p = new URLSearchParams(calls[0].body);
      expect(p.get("object")).toBe("whatsapp_business_account");
      expect(p.get("fields")).toBe(WHATSAPP_WEBHOOK_FIELDS.join(","));
      expect(calls[1].url).toContain("/waba1/subscribed_apps");
      const only = await connectWhatsAppWebhook({ appId: "a", appSecret: "s", callbackUrl: "c", verifyToken: "v" });
      expect(only).toHaveLength(1);
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("ignores coexistence echoes and history as inbound", async () => {
    const { inboundMessages } = await import("@/lib/whatsapp");
    const body = { entry: [{ changes: [
      { field: "smb_message_echoes", value: { message_echoes: [{ id: "e1", from: "918595937880", text: { body: "hi" } }] } },
      { field: "history", value: { history: [] } },
    ] }] };
    expect(inboundMessages(body)).toEqual([]);
  });
});
