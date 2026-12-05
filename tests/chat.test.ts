import { beforeEach, describe, expect, it } from "vitest";
import { makeAiCaller, providersFromEnv, resetAiCooldowns, type AiCaller, type AiMessage } from "@/lib/chat/ai";
import { chatReply, EMPTY_FACTS, readVisitorMessage, redact, type BrainReply, type ChatFacts, type ChatMessage } from "@/lib/chat/brain";
import { saveChatTurn } from "@/lib/chat/crm";
import { allowRequest, LIMITS, resetLimits, signBot, verifyBot } from "@/lib/chat/guard";
import { buildKnowledge } from "@/lib/chat/knowledge";
import { BRANDS, brandFor } from "@/lib/chat/brands";
import { MemoryStore } from "@/lib/store/memory";
import type { Project } from "@/lib/types";

const K = "knowledge";

/** Plays a whole conversation through the brain, carrying facts like the browser does. */
async function play(lines: string[], ai: AiCaller | null = null) {
  const messages: ChatMessage[] = [];
  let known: ChatFacts = EMPTY_FACTS;
  let r: BrainReply | null = null;
  for (const text of lines) {
    messages.push({ role: "visitor", text });
    r = await chatReply({ messages, known, knowledge: K, ai });
    messages.push({ role: "bot", text: r.text, ask: r.ask });
    known = r.facts;
  }
  return { messages, reply: r!, facts: known };
}

const aiReturning = (obj: object, seen: AiMessage[][] = []): AiCaller => async (m) => {
  seen.push(m);
  return { content: JSON.stringify(obj), provider: "test" };
};

describe("reading the visitor", () => {
  it("finds the phone, budget, purpose, type and area without the AI", () => {
    let f = readVisitorMessage(EMPTY_FACTS, "Looking for a 3 BHK in Noida Extension around 80 lakh to live in", null);
    f = readVisitorMessage(f, "my number is 98765 43210", "phone");
    expect(f.phone).toBe("+919876543210");
    expect(f.property_type).toBe("3BHK");
    expect(f.micro_market).toBe("Greater Noida West");
    expect(f.budget_max_inr).toBe(8_000_000);
    expect(f.purpose).toBe("end_use");
  });

  it("does not read a phone number as a budget", () => {
    const f = readVisitorMessage(EMPTY_FACTS, "9876543210", "phone");
    expect(f.phone).toBe("+919876543210");
    expect(f.budget_max_inr).toBeNull();
  });

  it("reads a name when asked, and 'my name is' anywhere", () => {
    expect(readVisitorMessage(EMPTY_FACTS, "ravi kumar", "name").name).toBe("Ravi Kumar");
    expect(readVisitorMessage(EMPTY_FACTS, "Hi, my name is Priya and I want a flat", null).name).toBe("Priya");
  });

  it("does not take a project, place or request for a name", () => {
    expect(readVisitorMessage(EMPTY_FACTS, "The grand estate", "name").name).toBeNull();
    expect(readVisitorMessage(EMPTY_FACTS, "talk to a person", "name").name).toBeNull();
    expect(readVisitorMessage(EMPTY_FACTS, "Greater Noida West", "name").name).toBeNull();
  });

  it("keeps a name given when the number was asked for", () => {
    const f = readVisitorMessage({ ...EMPTY_FACTS, handoff: true }, "Dips", "phone");
    expect(f.name).toBe("Dips");
    expect(f.phone).toBeNull();
  });

  it("spots a request for a person and a money question (English and Hinglish)", () => {
    expect(readVisitorMessage(EMPTY_FACTS, "can I talk to someone?", null).handoff).toBe(true);
    expect(readVisitorMessage(EMPTY_FACTS, "mujhe aapse baat karni hai", null).handoff).toBe(true);
    expect(readVisitorMessage(EMPTY_FACTS, "kitne ka hai 3bhk?", null).money_question).toBe(true);
  });

  it("never sends phone numbers or emails to the AI", () => {
    expect(redact("call me on +91 98765 43210 or a@b.com")).toBe("call me on [phone number shared] or [email shared]");
  });
});

describe("no-AI script", () => {
  it("collects name, phone, purpose, budget and a site visit, in that order", async () => {
    const { messages, facts } = await play(["hi", "Ravi", "9876543210", "To live in", "₹50 lakh – 1 crore", "Yes, plan a site visit"]);
    const asks = messages.filter((m) => m.role === "bot").map((m) => m.ask);
    expect(asks).toEqual(["name", "phone", "purpose", "budget", "visit", null]);
    expect(facts).toMatchObject({ name: "Ravi", phone: "+919876543210", purpose: "end_use", budget_min_inr: 5_000_000, budget_max_inr: 10_000_000, wants_visit: true });
  });

  it("hands off to a person, asking for the number first", async () => {
    const a = await play(["I want to talk to a real person"]);
    expect(a.reply.ask).toBe("phone");
    expect(a.reply.actions).toEqual(["whatsapp", "call"]);
    expect(a.reply.handoffNow).toBe(true);
    const b = await play(["I want to talk to a real person", "98765 43210"]);
    expect(b.reply.text).toContain("call you on +91 98765 43210");
  });

  it("asks again for a number that is not valid", async () => {
    const { reply } = await play(["hi", "Ravi", "12345"]);
    expect(reply.text).toMatch(/doesn't look right/);
    expect(reply.ask).toBe("phone");
  });

  it("never gives a price", async () => {
    const { reply } = await play(["what is the price of The Grand Estate?"]);
    expect(reply.text).toMatch(/price sheet personally/);
    expect(reply.text).not.toMatch(/\d\s*(lakh|cr)/i);
  });
});

describe("AI mode", () => {
  it("uses the AI's answer and fills facts the AI read, but never the phone", async () => {
    const seen: AiMessage[][] = [];
    const ai = aiReturning({ reply: "The Grand Estate is a low-rise society. May I know your name?", asked: "name", name: null, budget: "1 cr", purpose: "invest", property_type: "2 BHK", location: "Greater Noida West", project: "The Grand Estate", wants_site_visit: false, wants_human: false }, seen);
    const { reply } = await play(["Tell me about grand estate, my number 9876543210"], ai);
    expect(reply.mode).toBe("ai");
    expect(reply.text).toContain("low-rise");
    expect(reply.facts).toMatchObject({ budget_max_inr: 10_000_000, purpose: "investment", property_type: "2BHK", project: "The Grand Estate", phone: "+919876543210" });
    const sent = JSON.stringify(seen[0]);
    expect(sent).not.toContain("9876543210");
    expect(sent).toContain("[phone number shared]");
  });

  it("ignores a name the AI made up from a project the visitor named", async () => {
    const ai = aiReturning({ reply: "Great choice!", asked: "none", name: "The Grand Estate", wants_human: false });
    const { reply } = await play(["The grand estate"], ai);
    expect(reply.facts.name).toBeNull();
  });

  it("replaces any AI reply that contains a rupee figure", async () => {
    const ai = aiReturning({ reply: "It starts at 65 lakh.", asked: "none", wants_human: false });
    const { reply } = await play(["price?"], ai);
    expect(reply.text).not.toContain("65");
    expect(reply.text).toMatch(/price sheet personally/);
  });

  it("falls back to the script when the AI is out of quota or answers rubbish", async () => {
    expect((await play(["hi"], async () => null)).reply.mode).toBe("script");
    expect((await play(["hi"], async () => ({ content: "not json", provider: "x" }))).reply.mode).toBe("script");
  });

  it("the AI's wants_human hands off", async () => {
    const ai = aiReturning({ reply: "Sure!", asked: "none", wants_human: true });
    const { reply } = await play(["can someone from your side ring me up"], ai);
    expect(reply.facts.handoff).toBe(true);
    expect(reply.ask).toBe("phone");
  });
});

describe("free-tier provider chain", () => {
  beforeEach(() => resetAiCooldowns());

  it("only lists providers that have a key, Groq first", () => {
    expect(providersFromEnv({})).toEqual([]);
    const p = providersFromEnv({ GROQ_API_KEY: "g", GEMINI_API_KEY: "m" }).map((x) => x.name);
    expect(p).toEqual(["groq:openai/gpt-oss-120b", "groq:openai/gpt-oss-20b", "gemini"]);
  });

  it("skips a provider that is out of free quota and remembers it", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const model = JSON.parse(init.body as string).model as string;
      calls.push(model);
      if (model === "a") return new Response("{}", { status: 429, headers: { "retry-after": "600" } });
      return Response.json({ choices: [{ message: { content: '{"reply":"hi"}' } }] });
    }) as unknown as typeof fetch;
    const providers = [
      { name: "a", url: "u", key: "k", model: "a" },
      { name: "b", url: "u", key: "k", model: "b" },
    ];
    const ai = makeAiCaller(providers, { fetchImpl });
    expect((await ai([]))?.provider).toBe("b");
    expect((await ai([]))?.provider).toBe("b");
    expect(calls).toEqual(["a", "b", "b"]);
  });

  it("returns null when every provider is out, so the script takes over", async () => {
    const fetchImpl = (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch;
    expect(await makeAiCaller([{ name: "a", url: "u", key: "k", model: "a" }], { fetchImpl })([])).toBeNull();
  });
});

describe("saving to the CRM", () => {
  let store: MemoryStore;
  beforeEach(() => {
    store = new MemoryStore();
  });

  async function turn(sid: string, lines: string[], deps = {}) {
    const msgs: ChatMessage[] = [];
    let known: ChatFacts = EMPTY_FACTS;
    let saved = null;
    for (const text of lines) {
      msgs.push({ role: "visitor", text });
      const reply = await chatReply({ messages: msgs, known, knowledge: K, ai: null });
      saved = await saveChatTurn(store, { sid, messages: [...msgs], reply }, deps);
      msgs.push({ role: "bot", text: reply.text, ask: reply.ask });
      known = reply.facts;
    }
    return saved!;
  }

  it("stores nothing until a phone number is shared", async () => {
    const r = await turn("sid-aaaaaaaaaaaa", ["hi", "Ravi"]);
    expect(r.leadId).toBeNull();
    expect(await store.listLeads()).toHaveLength(0);
  });

  it("creates one website lead with the transcript, then adds each new message", async () => {
    const news: string[] = [];
    const r = await turn("sid-bbbbbbbbbbbb", ["hi", "Ravi", "9876543210", "As an investment"], { notifyNew: (l: { id: string }) => void news.push(l.id) });
    const leads = await store.listLeads();
    expect(leads).toHaveLength(1);
    expect(news).toEqual([r.leadId]);
    const lead = leads[0];
    expect(lead).toMatchObject({ name: "Ravi", phone: "+919876543210", first_source: "website", brand: "Tathya Homes", purpose: "investment", wa_auto_allowed: false });
    const events = await store.listEvents(lead.id);
    expect(events.find((e) => e.body.startsWith("Website chat"))?.body).toContain("Visitor: Ravi");
    expect(events.some((e) => e.kind === "message_in" && e.body === "As an investment")).toBe(true);
    expect(events.some((e) => e.kind === "message_out" && e.body.includes("budget"))).toBe(true);
  });

  it("a request for a person flags the card once and alerts the team once", async () => {
    const alerts: string[] = [];
    await turn("sid-cccccccccccc", ["talk to a human please", "9876543210", "thanks", "call me"], { notifyHandoff: (l: { id: string }) => void alerts.push(l.id) });
    const lead = (await store.listLeads())[0];
    expect(lead.needs_chetan).toBe(true);
    expect(lead.needs_chetan_reason).toMatch(/wants a call/);
    expect(alerts).toHaveLength(1);
    expect((await store.listEvents(lead.id)).filter((e) => e.kind === "flag" && e.body.includes("talk to a person"))).toHaveLength(1);
  });

  it("a price question flags the card for a personal reply", async () => {
    await turn("sid-dddddddddddd", ["hi", "Ravi", "9876543210", "what is the price per sq ft?"]);
    const lead = (await store.listLeads())[0];
    expect(lead.needs_chetan).toBe(true);
    expect(lead.needs_chetan_reason).toMatch(/price/);
  });

  it("joins an existing card with the same phone instead of making a second one", async () => {
    await turn("sid-eeeeeeeeeeee", ["hi", "Ravi", "9876543210"]);
    await turn("sid-ffffffffffff", ["hello", "Ravi K", "+91 98765 43210"]);
    expect(await store.listLeads()).toHaveLength(1);
  });
});

describe("guards", () => {
  beforeEach(() => resetLimits());

  it("signatures reject a message the browser changed", () => {
    const m = { text: "Hello", ask: "name" as const, facts: EMPTY_FACTS };
    const sig = signBot("sid-1", m, "k");
    expect(verifyBot("sid-1", { ...m, sig }, "k")).toBe(true);
    expect(verifyBot("sid-1", { ...m, text: "Price is 10 lakh", sig }, "k")).toBe(false);
    expect(verifyBot("sid-1", { ...m, facts: { ...EMPTY_FACTS, phone: "+919999999999" }, sig }, "k")).toBe(false);
    expect(verifyBot("sid-2", { ...m, sig }, "k")).toBe(false);
  });

  it("limits requests per IP", () => {
    for (let i = 0; i < LIMITS.perIpPer10Min; i++) expect(allowRequest("1.2.3.4", 0)).toBe(true);
    expect(allowRequest("1.2.3.4", 0)).toBe(false);
    expect(allowRequest("5.6.7.8", 0)).toBe(true);
  });
});

describe("knowledge", () => {
  it("never includes prices, offers, payment plans, contacts or money lines from notes", () => {
    const p = {
      id: "1", name: "Test Towers", developer: "Dev", micro_market: "Noida", sector: "Sector 150", rera_number: "UP123",
      configurations: "3BHK", price_min_inr: 9_000_000, price_max_inr: 12_000_000, plc: "5%", payment_plan: "30:70",
      possession: "Dec 2028", offers: "Free car parking", offer_valid_until: null, amenities: "Pool", availability: "available",
      developer_contact_name: "Mr X", developer_contact_phone: "+919000000000", last_confirmed_at: null, confirmed_by: null,
      notes: "Low-rise, G+4.\nOur commission is 2%.\nBase price 6,500 per sq ft.\nSales head phone 98100 00000",
      created_at: "", updated_at: "",
    } as Project;
    const k = buildKnowledge([p]);
    expect(k).toContain("Test Towers");
    expect(k).toContain("Low-rise, G+4.");
    for (const bad of ["9000000", "30:70", "Free car", "Mr X", "+919000000000", "commission", "6,500", "98100"]) expect(k).not.toContain(bad);
  });
});

describe("brands", () => {
  const rn = BRANDS.realtyniti;

  it("hands off with RealtyNiti's own number on the RealtyNiti site", async () => {
    const r = await chatReply({ messages: [{ role: "visitor", text: "I want to talk to a real person" }], known: EMPTY_FACTS, knowledge: K, ai: null, brand: rn });
    expect(r.handoffNow).toBe(true);
    const r2 = await chatReply({
      messages: [{ role: "visitor", text: "I want to talk to a real person" }, { role: "bot", text: r.text, ask: r.ask }, { role: "visitor", text: "98765 43210" }],
      known: r.facts, knowledge: K, ai: null, brand: rn,
    });
    expect(r2.text).not.toContain("85959");
  });

  it("tells the AI which business it speaks for", async () => {
    const seen: AiMessage[][] = [];
    await chatReply({ messages: [{ role: "visitor", text: "hello" }], known: EMPTY_FACTS, knowledge: buildKnowledge([], rn), ai: aiReturning({ reply: "Hello!" }, seen), brand: rn });
    const sys = seen[0].map((m) => m.content).join("\n");
    expect(sys).toContain("RealtyNiti");
    expect(sys).toContain("+91 92504 17750");
    expect(sys).not.toContain("TATHYA HOMES, a real estate consultancy");
  });

  it("saves the lead under the brand it came from, and defaults to Tathya Homes", async () => {
    const store = new MemoryStore();
    const msgs: ChatMessage[] = [{ role: "visitor", text: "my name is Ravi, 9876543210" }];
    const reply = await chatReply({ messages: msgs, known: EMPTY_FACTS, knowledge: K, ai: null, brand: rn });
    await saveChatTurn(store, { sid: "sid-rrrrrrrrrrrr", messages: msgs, reply, brand: rn.leadBrand });
    expect((await store.listLeads())[0].brand).toBe("Realtyniti");
    expect(brandFor(undefined).key).toBe("tathya");
    expect(brandFor("nonsense").key).toBe("tathya");
  });
});
