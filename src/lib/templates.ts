import { QUALIFYING_QUESTIONS } from "./intake-sop";
import { checkMoney } from "./price-guard";
import type { LeadSource, MessageTemplate } from "./types";

/*
 * Starter templates for the Enquiry Script Skill (SYS-01). All start
 * UNAPPROVED: Chetan approves each once before first use (Next steps #5).
 * None may carry a price, payment plan, discount or offer.
 */
export const DEFAULT_TEMPLATES: Omit<MessageTemplate, "approved_at" | "updated_at">[] = [
  {
    key: "first_reply.meta",
    channel: "meta",
    purpose: "First reply to a Meta lead form",
    body: "Hi {{name}}, this is Aisha from {{brand}}. Thanks for your enquiry on Facebook/Instagram. We help buyers and investors across Noida, Greater Noida and the Yamuna Expressway. Can I ask a few quick questions so we share only what fits you?",
  },
  {
    key: "first_reply.youtube",
    channel: "youtube",
    purpose: "First reply to a YouTube comment asking for details",
    body: "Hi {{name}}, Aisha from {{brand}} here. Thanks for watching and asking on YouTube. Happy to help you shortlist the right project. A few quick questions first?",
  },
  {
    key: "first_reply.whatsapp",
    channel: "whatsapp",
    purpose: "First reply to a new WhatsApp message from an unknown number",
    body: "Hi {{name}}, thanks for reaching out to {{brand}}. I'm Aisha. To suggest the right projects in Noida, Greater Noida or the Yamuna Expressway, can I ask you a few quick questions?",
  },
  {
    key: "first_reply.website",
    channel: "website",
    purpose: "First reply to a website form",
    body: "Hi {{name}}, Aisha from {{brand}} here. We got your enquiry from our website. A few quick questions so we can shortlist the right projects for you?",
  },
  {
    key: "first_reply.referral",
    channel: "referral",
    purpose: "First reply to a referral",
    body: "Hi {{name}}, Aisha from {{brand}} here. {{referrer}} mentioned you're looking at property. Glad to help. Can I ask a few quick questions?",
  },
  {
    key: "money_question.hold",
    channel: null,
    purpose: "Reply when a buyer asks about price, payment plan or offers",
    body: "Good question, {{name}}. One of our team members will get back to you shortly with the latest details.",
  },
  {
    key: "warm.project_overview",
    channel: null,
    purpose: "Pre-approved overview for warm leads (no figures)",
    body: "Hi {{name}}, based on what you shared, here are a few projects in {{micro_market}} worth a look. Would you like to plan a site visit this weekend?",
  },
  // Lead Catcher (SYS-02): the five questions, asked one at a time, in English and Hinglish.
  ...QUALIFYING_QUESTIONS.flatMap((q, i) => [
    { key: `question.${q.key}`, channel: null, purpose: `Question ${i + 1}: ${q.key.replace("_", " ")}`, body: q.ask },
    {
      key: `question.${q.key}.hi`,
      channel: null,
      purpose: `Question ${i + 1}: ${q.key.replace("_", " ")} (Hinglish)`,
      body: q.askHinglish,
    },
  ]),
  {
    key: "question.site_visit",
    channel: null,
    purpose: "Ask for a site visit after the five questions",
    body: "Thanks {{name}}! Would you like to see a couple of matching projects in person this weekend?",
  },
  {
    key: "question.site_visit.hi",
    channel: null,
    purpose: "Ask for a site visit after the five questions (Hinglish)",
    body: "Thanks {{name}}! Kya aap is weekend kuch matching projects dekhne aana chahenge?",
  },
  {
    key: "catcher.hot_handoff",
    channel: null,
    purpose: "Hot lead: tell the buyer a team member will call to fix the visit",
    body: "Great, {{name}}. One of our team members will call you shortly to fix a convenient time for the site visit.",
  },
  {
    key: "catcher.hot_booking",
    channel: null,
    purpose: "Hot lead: send the Site Visit Booker link",
    body: "Great, {{name}}! Pick a day and time that suits you for the site visit here: {{booking_link}}",
  },
  {
    key: "visit.confirmed",
    channel: null,
    purpose: "Site visit booked: confirmation to the buyer",
    body: "Your site visit is confirmed, {{name}}: {{when}}, {{area}}. {{address}} {{map_url}} One of our team members will meet you there. To change the time, use the same link: {{booking_link}}",
  },
  {
    key: "visit.reminder_evening",
    channel: null,
    purpose: "Site visit reminder, the evening before",
    body: "Hi {{name}}, a reminder of your site visit tomorrow, {{when}}, {{area}}. {{map_url}} See you there!",
  },
  {
    key: "visit.reminder_2h",
    channel: null,
    purpose: "Site visit reminder, two hours before",
    body: "Hi {{name}}, see you in about two hours for the site visit at {{when}}, {{area}}. {{map_url}}",
  },
  // Follow-up Clock (SYS-05): one gentle nudge per tag, never a figure.
  {
    key: "followup.hot",
    channel: null,
    purpose: "Follow-up for a hot lead",
    body: "Hi {{name}}, just checking in. Shall we fix a time for you to see the projects we discussed?",
  },
  {
    key: "followup.warm",
    channel: null,
    purpose: "Follow-up for a warm lead",
    body: "Hi {{name}}, any new thoughts on your search in {{micro_market}}? Happy to share options or set up a visit whenever you're ready.",
  },
  {
    key: "followup.cold",
    channel: null,
    purpose: "Follow-up for a cold lead",
    body: "Hi {{name}}, a quick hello from {{brand}}. If you're still exploring {{micro_market}}, I'm here whenever you want an update.",
  },
  {
    key: "catcher.cold_nurture",
    channel: null,
    purpose: "Cold lead: polite close, placed on the slow nurture list",
    body: "Thanks {{name}}, noted. I'll share new launches and updates in {{micro_market}} from time to time. Message here whenever you're ready.",
  },
];

/** The brand a lead enquired with when nothing else is known. */
export const DEFAULT_BRAND = "Realtyniti";

const FALLBACKS: Record<string, string> = {
  name: "there",
  brand: DEFAULT_BRAND,
  micro_market: "your preferred area",
  referrer: "A friend",
};

export class TemplateError extends Error {}

/**
 * How a customer is addressed in every message the CRM sends: their first name with "Ji"
 * ("Ravi Ji"), as Bro asked on 17 Dec 2026. Null when there is no name, so the usual fallback
 * ("there") is used without "Ji". A name that already ends in "ji" is left as it is.
 */
export function customerName(name: string | null | undefined): string | null {
  // NFKC turns "fancy" letters (𝓜𝓪𝓷𝓪𝓷, Ｍａｎａｎ) into plain ones.
  const full = name?.normalize("NFKC").trim().replace(/\s+/g, " ") ?? "";
  if (!full || !looksLikeName(full)) return null;
  const raw = full.split(" ")[0];
  const first = raw.charAt(0).toUpperCase() + raw.slice(1);
  return /ji$/i.test(first) ? first : `${first} Ji`;
}

/** Greetings, slogans and placeholders people type into a form's name box. */
const NOT_NAMES = new Set([
  "jai mata di", "jai mata ji", "jai shree ram", "jai shri ram", "jai shree krishna", "jai shri krishna", "radhe radhe",
  "har har mahadev", "om namah shivay", "ram ram", "hello", "hi", "test", "testing", "na", "n/a", "none", "abc", "xyz",
  "user", "customer", "buyer", "sir", "madam", "mr", "mrs", "ms", "dr", "om", "jai", "shree", "shri",
]);

/**
 * Whether a lead's name is fit to greet them with (17 Dec 2026: Facebook leads typed "F",
 * "jai mata di", "nikhil7060"...). Letters only, a first name of at least 2 letters, and not a
 * greeting or placeholder; otherwise the message uses the fallback ("there", or "Sir/Madam" in campaigns).
 */
export function looksLikeName(full: string): boolean {
  const lower = full.toLowerCase();
  if (NOT_NAMES.has(lower) || /[\d@_]/.test(full)) return false;
  const first = full.split(" ")[0].replace(/\.$/, "");
  if (NOT_NAMES.has(first.toLowerCase())) return false;
  // Letters plus combining marks, so Hindi names (राजेन्द्र) count.
  return /^\p{L}[\p{L}\p{M}]+$/u.test(first);
}

/** Problems that would stop a template being approved. */
export function templateProblems(body: string): string[] {
  const money = checkMoney(body);
  return money.mentionsMoney ? [`Mentions money (${money.matched.join(", ")}); Chetan sends these himself.`] : [];
}

/**
 * Fill a template for automatic sending. Refuses if the template is not
 * approved, or if the filled text mentions money (a variable could smuggle it in).
 */
export function renderForSending(t: MessageTemplate, vars: Record<string, string | null | undefined>): string {
  if (!t.approved_at) throw new TemplateError(`Template "${t.key}" is not approved yet.`);
  const text = t.body.replace(
    /\{\{(\w+)\}\}/g,
    (_, k: string) => (vars[k] ?? "").toString().trim() || FALLBACKS[k] || "",
  );
  const money = checkMoney(text);
  if (money.mentionsMoney) {
    throw new TemplateError(`Message for "${t.key}" mentions money (${money.matched.join(", ")}); held for Chetan.`);
  }
  return text.replace(/\s+([,.])/g, "$1").replace(/ {2,}/g, " ").trim();
}

export function firstReplyKey(source: LeadSource): string {
  const known = DEFAULT_TEMPLATES.some((t) => t.key === `first_reply.${source}`);
  return known ? `first_reply.${source}` : "first_reply.whatsapp";
}
