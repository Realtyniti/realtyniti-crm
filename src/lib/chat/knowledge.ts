import { checkMoney } from "../price-guard";
import type { Project } from "../types";
import { BRANDS, type ChatBrand } from "./brands";

/*
 * What the chat assistant knows: the Project Book (from the CRM's Projects screen) plus a few
 * fixed facts about the business. Prices, payment plans, PLC, offers and developer contacts are
 * never given to the AI, so it cannot repeat them. Project notes are included line by line, but
 * any line that mentions money, commission or a contact is left out.
 */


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

export function buildKnowledge(projects: Project[], brand: ChatBrand = BRANDS.tathya): string {
  const live = projects.filter((p) => p.availability !== "sold_out" && p.availability !== "on_hold");
  return [
    "BUSINESS:",
    ...brand.facts.map((f) => `- ${f}`),
    "",
    "PROJECTS (sizes are developers' indicative figures):",
    ...(live.length ? live.map(projectFacts) : ["- The team shares current projects on request."]),
  ].join("\n");
}
