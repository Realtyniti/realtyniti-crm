import { LEAD_SOURCES, type CampaignAudience, type LeadSource, type LeadStatus, type Temperature } from "./types";

export const STATUSES: LeadStatus[] = ["new", "qualifying", "qualified", "site_visit", "converted", "lost"];
export const TEMPERATURES: Temperature[] = ["hot", "warm", "cold"];

/** Reads the recipient filters from the New campaign form (or its preview link). */
export function audienceFromForm(fd: { getAll(name: string): unknown[]; get(name: string): unknown }): CampaignAudience {
  const list = <T extends string>(k: string, allowed: readonly T[]) =>
    fd.getAll(k).filter((v): v is T => typeof v === "string" && (allowed as readonly string[]).includes(v));
  const text = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null;
  };
  return {
    statuses: list("status", STATUSES),
    temperatures: list("temperature", TEMPERATURES),
    sources: list<LeadSource>("source", LEAD_SOURCES),
    area: text("area"),
    brand: text("brand"),
  };
}
