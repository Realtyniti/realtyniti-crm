import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthStore } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { bookingUrlFor } from "@/lib/catcher-config";
import { makeAiCaller, providersFromEnv } from "@/lib/chat/ai";
import { chatReply, EMPTY_FACTS, type BrainReply, type ChatFacts, type ChatMessage } from "@/lib/chat/brain";
import { saveChatTurn } from "@/lib/chat/crm";
import { allowedOrigin, allowRequest, LIMITS, signBot, verifyBot } from "@/lib/chat/guard";
import { buildKnowledge } from "@/lib/chat/knowledge";
import { brandFor, type ChatBrand } from "@/lib/chat/brands";
import { notifyNewLead, sendToMembers } from "@/lib/push";
import { getStore } from "@/lib/store";

/*
 * The website chat assistant (tathyahomes.com, realtyniti.com). Public, like the other intake routes, but only
 * answers pages on the allowed origins, with per-IP limits and signed assistant messages.
 * Set CHAT_ENABLED=0 to switch it off; the widget then shows call and WhatsApp buttons only.
 */

const FactsSchema = z.object({
  name: z.string().max(80).nullable(),
  phone: z.string().max(20).nullable(),
  budget_min_inr: z.number().nullable(),
  budget_max_inr: z.number().nullable(),
  purpose: z.enum(["end_use", "investment", "rental"]).nullable(),
  property_type: z.string().max(80).nullable(),
  micro_market: z.string().max(120).nullable(),
  project: z.string().max(80).nullable(),
  wants_visit: z.boolean(),
  handoff: z.boolean(),
  money_question: z.boolean(),
});

const AskSchema = z.enum(["name", "phone", "purpose", "budget", "visit"]).nullable();

const BodySchema = z.object({
  sid: z.string().regex(/^[A-Za-z0-9_-]{12,64}$/),
  messages: z
    .array(
      z.union([
        z.object({ role: z.literal("visitor"), text: z.string().trim().min(1).max(600) }),
        z.object({ role: z.literal("bot"), text: z.string().max(1500), ask: AskSchema, facts: FactsSchema, sig: z.string().max(100).optional() }),
      ]),
    )
    .min(1)
    .max(2 * LIMITS.visitorMessagesPerChat + 2),
  /** Which website the chat is on (its name, number and facts). */
  brand: z.enum(["tathya", "realtyniti"]).optional(),
  /** Honeypot: a hidden field people never fill in. */
  website: z.string().optional(),
});

const knowledgeCache = new Map<string, { text: string; at: number }>();
async function knowledge(brand: ChatBrand): Promise<string> {
  const hit = knowledgeCache.get(brand.key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.text;
  const text = buildKnowledge(await getStore().listProjects(), brand);
  knowledgeCache.set(brand.key, { text, at: Date.now() });
  return text;
}

function cors(origin: string | null): Record<string, string> {
  return origin
    ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400", vary: "origin" }
    : {};
}

export async function OPTIONS(req: Request) {
  const origin = allowedOrigin(req.headers.get("origin"));
  return new NextResponse(null, { status: origin ? 204 : 403, headers: cors(origin) });
}

export async function POST(req: Request) {
  const origin = allowedOrigin(req.headers.get("origin"));
  if (!origin) return NextResponse.json({ error: "origin not allowed" }, { status: 403 });
  const headers = cors(origin);
  if (process.env.CHAT_ENABLED === "0") return NextResponse.json({ error: "off" }, { status: 503, headers });

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (!allowRequest(ip)) return NextResponse.json({ error: "slow down" }, { status: 429, headers });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400, headers });
  const { sid, website } = parsed.data;
  const brand = brandFor(parsed.data.brand);
  if (website) return NextResponse.json({ error: "bad request" }, { status: 400, headers });

  // Keep only assistant messages this server signed; the browser cannot invent them.
  let known: ChatFacts = EMPTY_FACTS;
  const messages: ChatMessage[] = [];
  for (const m of parsed.data.messages) {
    if (m.role === "visitor") messages.push({ role: "visitor", text: m.text });
    else if (verifyBot(sid, m)) {
      messages.push({ role: "bot", text: m.text, ask: m.ask });
      known = m.facts as ChatFacts;
    }
  }
  if (messages[messages.length - 1]?.role !== "visitor") return NextResponse.json({ error: "bad request" }, { status: 400, headers });

  const store = getStore();
  let reply: BrainReply;
  if (messages.filter((m) => m.role === "visitor").length > LIMITS.visitorMessagesPerChat) {
    reply = {
      text: `Thanks for chatting! For anything more, please WhatsApp or call our team at ${brand.phoneDisplay}.`,
      ask: null,
      actions: ["whatsapp", "call"],
      quick: [],
      facts: known,
      mode: "script",
      handoffNow: false,
    };
  } else {
    const providers = providersFromEnv();
    reply = await chatReply({ messages, known, knowledge: await knowledge(brand), ai: providers.length ? makeAiCaller(providers) : null, brand });
  }

  const saved = await saveChatTurn(
    store,
    { sid, messages, reply, brand: brand.leadBrand },
    {
      bookingUrl: bookingUrlFor,
      notifyNew: (lead) => after(() => notifyNewLead(getAuthStore(), lead)),
      notifyHandoff: (lead) =>
        after(async () => {
          try {
            const auth = getAuthStore();
            const ids = (await auth.listMembers()).filter((m) => m.active && (can(m.role, "leads.all") || m.id === lead.assigned_to)).map((m) => m.id);
            await sendToMembers(auth, ids, { title: "Call request (website chat)", body: `${lead.name ?? "A visitor"} wants a call from the team`, url: `/leads/${lead.id}`, tag: `lead-${lead.id}` });
          } catch (e) {
            console.error("handoff alert failed", e);
          }
        }),
    },
  );

  const actions = [...reply.actions];
  if (saved.bookingUrl) actions.push("book");
  const bot = { role: "bot" as const, text: reply.text, ask: reply.ask, facts: reply.facts };
  return NextResponse.json(
    {
      message: { ...bot, sig: signBot(sid, bot) },
      actions,
      quick: reply.quick,
      bookingUrl: saved.bookingUrl,
      mode: reply.mode,
    },
    { headers },
  );
}
