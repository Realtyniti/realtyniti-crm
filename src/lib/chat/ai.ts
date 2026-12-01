/*
 * Free-tier AI for the chat assistant. Every provider here speaks the OpenAI-style
 * "chat completions" format, and each is tried in turn:
 *
 *   1. Groq (GROQ_API_KEY): main model, then a smaller model with its own daily limit.
 *   2. Google Gemini (GEMINI_API_KEY), optional second free provider.
 *
 * "No billing" is the safety net: the keys come from free accounts with no card on file,
 * so when a daily free limit runs out the provider answers 429 and never charges.
 * A provider that answers 429 is skipped until its retry time, and when every provider is
 * out the assistant switches to its no-AI script (brain.ts). Nothing here can create a bill.
 */

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiProvider {
  name: string;
  url: string;
  key: string;
  model: string;
  /** Extra request fields this model understands (e.g. a low reasoning effort). */
  extra?: Record<string, unknown>;
}

export interface AiResult {
  content: string;
  provider: string;
}

export type AiCaller = (messages: AiMessage[]) => Promise<AiResult | null>;

/** The providers that have a key set, in the order they are tried. */
export function providersFromEnv(env: Record<string, string | undefined> = process.env): AiProvider[] {
  const list: AiProvider[] = [];
  if (env.GROQ_API_KEY) {
    const url = "https://api.groq.com/openai/v1/chat/completions";
    const models = (env.CHAT_GROQ_MODELS || "openai/gpt-oss-120b,openai/gpt-oss-20b").split(",").map((m) => m.trim()).filter(Boolean);
    for (const model of models) {
      list.push({
        name: `groq:${model}`,
        url,
        key: env.GROQ_API_KEY,
        model,
        extra: model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : undefined,
      });
    }
  }
  if (env.GEMINI_API_KEY) {
    list.push({
      name: "gemini",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      key: env.GEMINI_API_KEY,
      model: env.CHAT_GEMINI_MODEL || "gemini-flash-lite-latest",
    });
  }
  return list;
}

/** Provider name -> time (ms) before which it is not tried again (after a 429 or an outage). */
const coolingUntil = new Map<string, number>();

export function resetAiCooldowns() {
  coolingUntil.clear();
}

function retryAfterMs(res: Response): number {
  const h = res.headers.get("retry-after");
  const s = h ? Number(h) : NaN;
  // Clamp: at least a minute, at most an hour (daily limits reset on their own; we just retry hourly).
  return Math.min(Math.max(Number.isFinite(s) ? s * 1000 : 10 * 60_000, 60_000), 60 * 60_000);
}

export function makeAiCaller(
  providers: AiProvider[],
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number } = {},
): AiCaller {
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  return async (messages) => {
    for (const p of providers) {
      if ((coolingUntil.get(p.name) ?? 0) > now()) continue;
      try {
        const res = await doFetch(p.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
          body: JSON.stringify({
            model: p.model,
            messages,
            temperature: 0.3,
            max_tokens: 700,
            response_format: { type: "json_object" },
            ...p.extra,
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        });
        if (res.status === 429 || res.status === 402 || res.status === 403) {
          // Out of free quota (or the account wants billing): skip this provider for a while.
          coolingUntil.set(p.name, now() + retryAfterMs(res));
          continue;
        }
        if (!res.ok) {
          if (res.status >= 500) coolingUntil.set(p.name, now() + 60_000);
          console.error("chat ai error", p.name, res.status);
          continue;
        }
        const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (content) return { content, provider: p.name };
      } catch (e) {
        console.error("chat ai failed", p.name, (e as Error).name);
      }
    }
    return null;
  };
}
