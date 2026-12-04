import { checkMoney } from "../price-guard";
import type { Project } from "../types";

/*
 * What the chat assistant knows: the Project Book (from the CRM's Projects screen) plus a few
 * fixed facts about the business. Prices, payment plans, PLC, offers and developer contacts are
 * never given to the AI, so it cannot repeat them. Project notes are included line by line, but
 * any line that mentions money, commission or a contact is left out.
 */

export const BUSINESS_FACTS = [
  "Business: TATHYA HOMES, a real estate consultancy in Greater Noida West, Uttar Pradesh. RealtyNiti is its brand. Tagline: 'Aapke faislon ka sahi aadhar' (facts first, then decisions).",
  "Phone and WhatsApp: +91 85959 37880. Website: tathyahomes.com.",
  "Areas covered: mainly Greater Noida West (Noida Extension), Greater Noida and Noida, plus nearby NCR.",
  "Services: residential (apartments, villas, plots), commercial and investment property, site visits (planned and accompanied), booking, paperwork checks and home-loan coordination with banks.",
  "First consultation is free. Any fee for a specific service is discussed upfront.",
  "The website also lists The Royal Estate (residential, Greater Noida / NCR) and Ace Divino (residential apartments, Greater Noida West). Details for these are shared by the team on request.",
];

const PRIVATE_LINE = /commission|brokerage|margin|payout|incentive|contact|phone|mobile|\+91|whatsapp|internal|do not share|confidential/i;

function publicNotes(notes: string | null): string | null {
  if (!notes) return null;
  const lines = notes
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l && !PRIVATE_LINE.test(l) && !checkMoney(l).mentionsMoney);
  const text = lines.join(" ").slice(0, 700);
  return text || null;
}

export function projectFacts(p: Project): string {
  const parts = [
    `${p.name} by ${p.developer}`,
    `Location: ${[p.sector, p.micro_market].filter(Boolean).join(", ")}`,
    p.rera_number ? `UP RERA: ${p.rera_number}` : "No RERA number on record",
    p.configurations ? `Homes: ${p.configurations}` : null,
    p.possession ? `Possession: ${p.possession}` : null,
    p.amenities ? `Amenities: ${p.amenities.slice(0, 400)}` : null,
    publicNotes(p.notes),
  ];
  return "- " + parts.filter(Boolean).join(". ");
}

export function buildKnowledge(projects: Project[]): string {
  const live = projects.filter((p) => p.availability !== "sold_out" && p.availability !== "on_hold");
  return [
    "BUSINESS:",
    ...BUSINESS_FACTS.map((f) => `- ${f}`),
    "",
    "PROJECTS (sizes are developers' indicative figures):",
    ...(live.length ? live.map(projectFacts) : ["- The team shares current projects on request."]),
  ].join("\n");
}
