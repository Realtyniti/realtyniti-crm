import { normalisePhone } from "../phone";
import { customerName } from "../templates";
import { parseBudget, parseMicroMarket, parsePropertyType, parsePurpose } from "../parse";
import { checkMoney } from "../price-guard";
import type { Purpose } from "../types";
import type { AiCaller, AiMessage } from "./ai";
import { BRANDS, type ChatBrand } from "./brands";

/*
 * The assistant's brain. It knows nothing about websites or WhatsApp: it takes a conversation
 * and what is known about the visitor, and returns the next reply plus what it learned. The
 * website chat (api/chat) uses it today; the WhatsApp Lead Catcher can call the same function
 * once WhatsApp goes live.
 *
 * Two modes:
 *  - "ai": a free-tier model answers questions from the Project Book and collects details;
 *  - "script": no AI (free limit used up, or no key set). A fixed, friendly question flow that
 *    still collects name, phone, purpose, budget and a site visit, and hands off to a person.
 *
 * Guardrails in both modes: no prices, payment plans, discounts or offers ever go out (the CRM's
 * price guard), a visitor's phone number is never sent to the AI, and anyone who asks for a
 * person is handed off.
 */


export type Ask = "name" | "phone" | "purpose" | "budget" | "visit" | null;
export type Action = "whatsapp" | "call" | "book";

export interface ChatMessage {
  role: "visitor" | "bot";
  text: string;
  /** For a bot message: what it asked the visitor. */
  ask?: Ask;
}

export interface ChatFacts {
  name: string | null;
  phone: string | null;
  budget_min_inr: number | null;
  budget_max_inr: number | null;
  purpose: Purpose | null;
  property_type: string | null;
  micro_market: string | null;
  project: string | null;
  wants_visit: boolean;
  handoff: boolean;
  money_question: boolean;
}

export const EMPTY_FACTS: ChatFacts = {
  name: null,
  phone: null,
  budget_min_inr: null,
  budget_max_inr: null,
  purpose: null,
  property_type: null,
  micro_market: null,
  project: null,
  wants_visit: false,
  handoff: false,
  money_question: false,
};

export interface BrainReply {
  text: string;
  ask: Ask;
  actions: Action[];
  quick: string[];
  facts: ChatFacts;
  mode: "ai" | "script";
  /** This turn is the one where the visitor asked for a person. */
  handoffNow: boolean;
}

// ---------- reading the visitor's messages ----------

const PHONE_RE = /(?:\+|00)?\d[\d\s().-]{8,16}\d/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const HUMAN_RE =
  /\b(human|real person|actual person|agent|executive|sales ?(person|team)|someone|talk to (you|a|your|the)|speak (to|with)|call me|callback|call back|ring me|baat kar\w*|phone kar\w*|call kar\w*|manager|representative|insaan|aadmi)\b/i;
const YES_RE = /\b(yes|yeah|yep|sure|ok|okay|haan|han|ji|zaroor|jarur|book|please)\b/i;
const NO_RE = /\b(no|nope|not now|later|nahi|nahin|baad mein)\b/i;
const VISIT_RE = /\b(site ?visit|visit the (site|project)|see the (site|project|flat)|dekhna|dekhne|show me the (site|flat))\b/i;
const BUDGET_UNIT_RE = /₹|\brs\.?\b|\b\d+(\.\d+)?\s*(l|lac|lacs|lakh|lakhs|cr|crore|crores)\b/i;
const TYPE_RE = /\d\s*\.?\s*(bhk|bh|bedroom)|\b(plot|villa|studio|commercial|shop|office|retail|penthouse|duplex)\b/i;
const KNOWN_MARKETS = ["Yamuna Expressway", "Greater Noida West", "Greater Noida", "Noida", "Ghaziabad", "Delhi NCR"];

export function findPhone(text: string): string | null {
  for (const m of text.match(PHONE_RE) ?? []) {
    const p = normalisePhone(m);
    if (p) return p;
  }
  return null;
}

/** Text with phone numbers and emails removed, for anything that goes to the AI. */
export function redact(text: string): string {
  return text.replace(EMAIL_RE, "[email shared]").replace(PHONE_RE, (m) => (normalisePhone(m) || m.replace(/\D/g, "").length >= 10 ? "[phone number shared]" : m));
}

const NOT_A_NAME =
  /\b(estate|project|projects|tower|towers|homes?|grand|royal|ace|arte|divino|nirala|bhk|flat|flats|apartment|plot|villa|price|rate|site|visit|person|human|agent|call|talk|brochure|plans?|details|show|tell|send|want|need|looking|interested|noida|greater|sector|west|yes|no|ok|okay|later|thanks|thank|please|what|why|how|where|when)\b/i;

function cleanName(text: string): string | null {
  const t = text
    .replace(/^(hi|hello|hey|namaste)[,!.\s]*/i, "")
    .replace(/^(my name is|my name's|i am|i'm|this is|it's|mera naam|main|me)\s+/i, "")
    .replace(/\s+(hai|hoon|hu|here)\s*[.!]*$/i, "")
    .replace(/[^\p{L}\s.'-]/gu, "")
    .trim();
  if (!t || t.length > 40 || t.split(/\s+/).length > 4 || text.includes("?")) return null;
  if (/^(yes|no|ok|okay|hi|hello|sure|thanks|thank you)$/i.test(t)) return null;
  // A project, a place or a request is not a name ("The grand estate", "talk to a person").
  if (NOT_A_NAME.test(t)) return null;
  return t.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

function purposeFrom(text: string, askedPurpose: boolean): Purpose | null {
  const p = parsePurpose(text);
  if (p) return p;
  if (askedPurpose) {
    if (/\b(live|living|stay|self|own|buy|end|rehne|khud|family)\b/i.test(text)) return "end_use";
    if (/\b(invest|return|appreciation)\b/i.test(text)) return "investment";
  }
  return null;
}

/** Applies one visitor message (answering `asked`) to what we know. Never wipes a known fact. */
export function readVisitorMessage(facts: ChatFacts, text: string, asked: Ask): ChatFacts {
  const f = { ...facts };
  const phone = findPhone(text);
  if (phone) f.phone = phone;
  const withoutPhone = text.replace(PHONE_RE, " ");

  if (!f.name) {
    const said = /\b(?:my name is|i am|i'm|this is|mera naam)\s+([\p{L}][\p{L} .'-]{0,38})/iu.exec(withoutPhone);
    if (said) f.name = cleanName(said[1].split(/\s+(?:and|aur|from|looking|,)\b/i)[0]);
    else if (asked === "name") f.name = cleanName(withoutPhone);
    // Asked for a number but given a short name instead ("Dips"): keep the name, ask for the number again.
    else if (asked === "phone" && !phone && !/\d/.test(withoutPhone)) f.name = cleanName(withoutPhone);
  }
  if (f.budget_max_inr == null && f.budget_min_inr == null && (asked === "budget" || BUDGET_UNIT_RE.test(withoutPhone))) {
    // "3 BHK" or "1,200 sq ft" is not a budget.
    const b = parseBudget(withoutPhone.replace(/\d\s*\.?\s*(bhk|bh|bedroom)s?/gi, " ").replace(/\d[\d,.]*\s*(sq\.?\s*ft|sqft|square|sq\s*m|floor|floors|min|mins|minutes|km)\b/gi, " "));
    if (b) {
      f.budget_min_inr = b.min;
      f.budget_max_inr = b.max;
    }
  }
  if (!f.purpose) f.purpose = purposeFrom(withoutPhone, asked === "purpose");
  if (!f.property_type && TYPE_RE.test(withoutPhone)) f.property_type = parsePropertyType(withoutPhone);
  if (!f.micro_market) {
    const m = parseMicroMarket(withoutPhone);
    if (m && KNOWN_MARKETS.some((k) => m.startsWith(k))) f.micro_market = m;
  }
  if (!f.wants_visit && ((asked === "visit" && YES_RE.test(text) && !NO_RE.test(text)) || VISIT_RE.test(text))) f.wants_visit = true;
  if (HUMAN_RE.test(text)) f.handoff = true;
  if (checkMoney(text, { incoming: true }).mentionsMoney) f.money_question = true;
  return f;
}

// ---------- what to ask next ----------

export function nextAsk(f: ChatFacts): Ask {
  if (f.handoff && !f.phone) return "phone";
  if (f.handoff) return null;
  if (!f.name) return "name";
  if (!f.phone) return "phone";
  if (!f.purpose) return "purpose";
  if (f.budget_min_inr == null && f.budget_max_inr == null) return "budget";
  if (!f.wants_visit) return "visit";
  return null;
}

const QUICK: Record<Exclude<Ask, null>, string[]> = {
  name: [],
  phone: [],
  purpose: ["To live in", "As an investment"],
  budget: ["Under ₹50 lakh", "₹50 lakh – 1 crore", "₹1 – 2 crore", "Above ₹2 crore"],
  visit: ["Yes, plan a site visit", "Not now"],
};

function quickFor(ask: Ask, f: ChatFacts): string[] {
  if (ask) return QUICK[ask];
  return f.handoff ? [] : ["Talk to a person"];
}

function firstName(f: ChatFacts): string {
  return f.name ? `, ${customerName(f.name)}` : "";
}

const PRICE_LINE = "Prices and offers change often, so our team shares the latest price sheet personally.";

function showPhone(p: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

function handoffText(f: ChatFacts, b: ChatBrand): string {
  const BUSINESS_PHONE_DISPLAY = b.phoneDisplay;
  return f.phone
    ? `Thank you${firstName(f)}! I've asked our team to call you on ${showPhone(f.phone)} shortly. If it's urgent, WhatsApp or call us at ${BUSINESS_PHONE_DISPLAY}.`
    : f.name
      ? `Thanks${firstName(f)}! Please share your mobile number and our team will call you shortly. You can also WhatsApp or call us right away at ${BUSINESS_PHONE_DISPLAY}.`
      : `Sure, I'll connect you with our team. Please share your mobile number and they'll call you shortly. You can also WhatsApp or call us right away at ${BUSINESS_PHONE_DISPLAY}.`;
}

const ASK_TEXT: Record<Exclude<Ask, null>, (f: ChatFacts) => string> = {
  name: () => "May I know your name?",
  phone: (f) => `Thanks${firstName(f)}! What's your mobile number? Our team will send project details and floor plans on WhatsApp.`,
  purpose: () => "Are you buying a home to live in, or as an investment?",
  budget: () => "What budget range do you have in mind?",
  visit: () => "Would you like to visit the site? We plan the visit at your convenience and go with you.",
};

const QUESTION_RE = /\?|\b(what|which|where|when|how|is there|are there|do you|does|can you|kya|kahan|kaise|kab|kaun)\b/i;

/** The no-AI flow. */
export function scriptedReply(f: ChatFacts, lastVisitorText: string, lastAsk: Ask, handoffNow: boolean, b: ChatBrand = BRANDS.tathya): BrainReply {
  const ask = nextAsk(f);
  const parts: string[] = [];
  if (f.handoff) {
    parts.push(handoffText(f, b));
  } else {
    if (lastAsk === "phone" && !f.phone && /\d{5,}/.test(lastVisitorText.replace(/\D/g, "")))
      parts.push("That number doesn't look right. Please share a 10-digit mobile number.");
    else if (checkMoney(lastVisitorText, { incoming: true }).mentionsMoney) parts.push(PRICE_LINE);
    else if (QUESTION_RE.test(lastVisitorText) && lastAsk !== ask) parts.push("Good question! Our team will answer that personally when they reach you.");
    if (!parts.length || !parts[0].startsWith("That number")) {
      parts.push(ask ? ASK_TEXT[ask](f) : `Thank you${firstName(f)}! Our team has your details and will get in touch shortly.`);
    }
  }
  return {
    text: parts.join(" "),
    ask,
    actions: f.handoff ? ["whatsapp", "call"] : [],
    quick: quickFor(ask, f),
    facts: f,
    mode: "script",
    handoffNow,
  };
}

// ---------- the AI path ----------

function knownLine(f: ChatFacts): string {
  const known = [
    f.name ? `name ${f.name}` : null,
    f.phone ? "mobile number (already shared, never repeat it)" : null,
    f.purpose ? `purpose ${f.purpose === "end_use" ? "to live in" : f.purpose}` : null,
    f.budget_min_inr != null || f.budget_max_inr != null ? "budget" : null,
    f.property_type ? `type ${f.property_type}` : null,
    f.micro_market ? `area ${f.micro_market}` : null,
    f.project ? `project ${f.project}` : null,
    f.wants_visit ? "wants a site visit" : null,
  ].filter(Boolean);
  return known.length ? known.join("; ") : "nothing yet";
}

export function systemPrompt(knowledge: string, f: ChatFacts, ask: Ask, b: ChatBrand = BRANDS.tathya): string {
  return `You are the website assistant of ${b.name}, a real estate advisory in Noida and Greater Noida. You chat with visitors on ${b.site}. Always speak as ${b.name}.

Answer only from the facts below. If something is not in them, say the team will confirm it. Never invent figures, dates, distances or approvals.
NEVER state any price, rate, per sq ft cost, payment plan, EMI, discount, offer or booking amount, and never write rupee amounts. If asked, say prices and offers change often and the team shares the latest price sheet personally.
Stay on property topics. Be warm, brief (2 to 4 short sentences), and reply in the visitor's language (English, Hindi or Hinglish).
After answering, ask for at most ONE missing detail, in this order: name, mobile number (for WhatsApp details), buying to live in or invest, budget, site visit. Do not ask for anything already known. Ask for the mobile number naturally, e.g. to send floor plans or brochures.
If the visitor wants a real person, a call or a callback, set wants_human true and (if no mobile number yet) ask for it.
Never ask for or mention email, Aadhaar, PAN, bank details or OTPs.

Known about this visitor: ${knownLine(f)}.
Suggested next detail to ask: ${ask ?? "none, just help"}.

${knowledge}

Reply with ONLY a JSON object:
{"reply": string, "asked": "name"|"phone"|"purpose"|"budget"|"visit"|"none", "name": string|null, "budget": string|null, "purpose": "live"|"invest"|null, "property_type": string|null, "location": string|null, "project": string|null, "wants_site_visit": boolean, "wants_human": boolean}
Fill name, budget, purpose, property_type, location and project only from what the visitor said; otherwise null.`;
}

interface AiJson {
  reply?: unknown;
  asked?: unknown;
  name?: unknown;
  budget?: unknown;
  purpose?: unknown;
  property_type?: unknown;
  location?: unknown;
  project?: unknown;
  wants_site_visit?: unknown;
  wants_human?: unknown;
}

const str = (v: unknown, max = 80): string | null => (typeof v === "string" && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim().slice(0, max) : null);

export function parseAiJson(content: string): AiJson | null {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(content.slice(start, end + 1)) as AiJson;
  } catch {
    return null;
  }
}

/** Fills only unknown facts from what the AI read. The phone number never comes from the AI. */
function mergeAi(f: ChatFacts, j: AiJson, visitorText: string): ChatFacts {
  const out = { ...f };
  if (!out.name) {
    // Only a name the visitor actually typed in this message.
    const n = str(j.name, 40);
    if (n && visitorText.toLowerCase().includes(n.toLowerCase())) out.name = cleanName(n);
  }
  if (out.budget_min_inr == null && out.budget_max_inr == null) {
    const b = parseBudget(str(j.budget));
    if (b) {
      out.budget_min_inr = b.min;
      out.budget_max_inr = b.max;
    }
  }
  if (!out.purpose) {
    const p = str(j.purpose);
    out.purpose = p === "invest" ? "investment" : p === "live" ? "end_use" : parsePurpose(p);
  }
  if (!out.property_type) {
    const t = str(j.property_type, 40);
    if (t && TYPE_RE.test(t)) out.property_type = parsePropertyType(t);
  }
  if (!out.micro_market) {
    const m = parseMicroMarket(str(j.location));
    if (m && KNOWN_MARKETS.some((k) => m.startsWith(k))) out.micro_market = m;
  }
  if (!out.project) out.project = str(j.project, 60);
  if (j.wants_site_visit === true) out.wants_visit = true;
  if (j.wants_human === true) out.handoff = true;
  return out;
}

const ASKS = new Set(["name", "phone", "purpose", "budget", "visit"]);

/**
 * One turn. `messages` ends with the visitor's new message; `known` is what was known before it.
 * Falls back to the script when `ai` is null or returns nothing usable.
 */
export async function chatReply(input: {
  messages: ChatMessage[];
  known: ChatFacts;
  knowledge: string;
  ai: AiCaller | null;
  brand?: ChatBrand;
}): Promise<BrainReply> {
  const { messages, knowledge, ai } = input;
  const brand = input.brand ?? BRANDS.tathya;
  const last = messages[messages.length - 1];
  if (!last || last.role !== "visitor") throw new Error("The last message must be the visitor's.");
  const prevBot = [...messages.slice(0, -1)].reverse().find((m) => m.role === "bot");
  const lastAsk = prevBot?.ask ?? null;
  let facts = readVisitorMessage(input.known, last.text, lastAsk);
  const handoffBefore = input.known.handoff;

  if (ai) {
    const history: AiMessage[] = messages.slice(-12).map((m) => ({
      role: m.role === "visitor" ? "user" : "assistant",
      content: m.role === "visitor" ? redact(m.text).slice(0, 600) : m.text.slice(0, 600),
    }));
    const res = await ai([{ role: "system", content: systemPrompt(knowledge, facts, nextAsk(facts), brand) }, ...history]);
    const j = res ? parseAiJson(res.content) : null;
    const reply = j ? str(j.reply, 1200) : null;
    if (j && reply) {
      facts = mergeAi(facts, j, last.text);
      const handoffNow = facts.handoff && !handoffBefore;
      let text = reply;
      let asked = typeof j.asked === "string" && ASKS.has(j.asked) ? (j.asked as Ask) : null;
      // The price guard: a reply with a rupee figure is replaced, whatever the AI wrote.
      if (checkMoney(text).matched.some((m) => m === "rupee amount" || m === "lakh/crore")) {
        const ask = nextAsk(facts);
        text = `${PRICE_LINE} ${ask ? ASK_TEXT[ask](facts) : "Is there anything else I can help with?"}`;
        asked = ask;
      }
      // A handoff without a number must ask for one; with a number, say what happens next.
      const phoneNow = !!facts.phone && !input.known.phone;
      if (facts.handoff && (handoffNow || phoneNow || !facts.phone)) {
        text = handoffText(facts, brand);
        asked = facts.phone ? null : "phone";
      }
      return {
        text,
        ask: asked,
        actions: facts.handoff ? ["whatsapp", "call"] : [],
        quick: quickFor(asked, facts),
        facts,
        mode: "ai",
        handoffNow,
      };
    }
  }
  return scriptedReply(facts, last.text, lastAsk, facts.handoff && !handoffBefore, brand);
}
