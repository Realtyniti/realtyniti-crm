/*
 * The businesses the website assistant can speak for. Each website loads the same widget with
 * its own brand key; the assistant then uses that business's name, number and facts, and the
 * lead is saved under that brand.
 */

export type BrandKey = "tathya" | "realtyniti";

export interface ChatBrand {
  key: BrandKey;
  /** Saved on the lead card (lead.brand); matches the brands the CRM's templates greet with. */
  leadBrand: string;
  /** How the assistant names the business. */
  name: string;
  site: string;
  phoneDisplay: string;
  facts: string[];
}

export const BRANDS: Record<BrandKey, ChatBrand> = {
  tathya: {
    key: "tathya",
    leadBrand: "Tathya Homes",
    name: "TATHYA HOMES",
    site: "tathyahomes.com",
    phoneDisplay: "+91 85959 37880",
    facts: [
      "Business: TATHYA HOMES, a real estate consultancy in Greater Noida West, Uttar Pradesh. RealtyNiti is its brand. Tagline: 'Aapke faislon ka sahi aadhar' (facts first, then decisions).",
      "Phone and WhatsApp: +91 85959 37880. Website: tathyahomes.com.",
      "Areas covered: mainly Greater Noida West (Noida Extension), Greater Noida and Noida, plus nearby NCR.",
      "Services: residential (apartments, villas, plots), commercial and investment property, site visits (planned and accompanied), booking, paperwork checks and home-loan coordination with banks.",
      "First consultation is free. Any fee for a specific service is discussed upfront.",
      "The website also lists The Royal Estate (residential, Greater Noida / NCR) and Ace Divino (residential apartments, Greater Noida West). Details for these are shared by the team on request.",
    ],
  },
  realtyniti: {
    key: "realtyniti",
    leadBrand: "Realtyniti",
    name: "RealtyNiti",
    site: "realtyniti.com",
    phoneDisplay: "+91 92504 17750",
    facts: [
      "Business: RealtyNiti, real estate advisory for considered decisions across Noida, Greater Noida and Delhi NCR. Tagline: 'Real Estate Ki Sahi Niti'. RealtyNiti is a brand of TATHYA HOMES.",
      "Phone and WhatsApp: +91 92504 17750. Email: sales.realtyniti@gmail.com. Website: realtyniti.com.",
      "RealtyNiti is an authorised partner for Nirala Grand and The Grand Estate, and a channel partner for ACE Arte.",
      "Services: shortlisting and comparing projects, planned and accompanied site visits, booking support, paperwork checks and home-loan coordination with banks.",
      "First consultation is free.",
    ],
  },
};

export function brandFor(key: string | null | undefined): ChatBrand {
  return BRANDS[(key as BrandKey) in BRANDS ? (key as BrandKey) : "tathya"];
}
