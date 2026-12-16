import { GRAPH_API } from "./intake/meta";

/*
 * WhatsApp Cloud API (Meta). Free-text messages can only be sent within 24
 * hours of the buyer's last message; outside that window Meta requires a
 * pre-registered "message template", used here for the first contact with
 * Meta/website leads and for alerts to Chetan.
 */

export interface MetaTemplateRef {
  name: string;
  language: string;
  params: string[];
  /**
   * For templates Meta stores with named variables ({{name}}, {{area}}): the variable names, in the
   * same order as params. Absent means numbered variables ({{1}}, {{2}}).
   */
  paramNames?: string[];
  /** Public https link to the header picture, for templates with an image header. */
  headerImage?: string | null;
  /** The message as the buyer will read it, for the CRM's log (Meta only gets the parts). */
  preview?: string;
}

/** Who is sending and why. Omitted means an automatic message from the bot, the strictest case. */
export interface SendContext {
  leadId?: string | null;
  /** True (the default) for anything the CRM sends on its own; false only for a reply Chetan typed. */
  automated?: boolean;
  actor?: "chetan" | "bot" | "system";
  /**
   * The message's stable identity, e.g. "in:<wamid>:question.budget", "followup:<lead>:<due time>",
   * "manual:<form id>". Reserved in the database before Meta is called (unique), so the same logical
   * message is sent at most once however many webhooks, cron runs or clicks trigger it.
   * Required for every automatic message.
   */
  sendKey?: string | null;
  /** The marketing campaign this message belongs to. */
  campaignId?: string | null;
}

export interface SendResult {
  /**
   * sent: Meta accepted it. dry_run: WhatsApp not connected. blocked: stopped by the send gate. failed: Meta refused it.
   * uncertain: no clear answer from Meta (timeout, network error, server error), so it may or may not
   * have been delivered. Never retried; Chetan is asked to check.
   * sending: only on a duplicate, when the first attempt is still waiting for Meta.
   */
  status: "sent" | "dry_run" | "blocked" | "failed" | "uncertain" | "sending";
  wamid: string | null;
  error?: string | null;
  /** The same reply form was submitted twice; nothing new was sent. */
  duplicate?: boolean;
}

/** True when the message went out (or would have, in dry-run mode). */
export const delivered = (r: SendResult) => r.status === "sent" || r.status === "dry_run";

/**
 * Why a send to Meta did not succeed.
 * rejected: Meta answered with a 4xx error, so the message was definitely not accepted.
 * uncertain: timeout, network failure, 5xx or an unreadable answer: Meta may have queued it.
 */
export class WhatsAppSendError extends Error {
  constructor(
    readonly kind: "rejected" | "uncertain",
    message: string,
  ) {
    super(message);
    this.name = "WhatsAppSendError";
  }
}

/** How long to wait for Meta before treating the send as uncertain. */
export const SEND_TIMEOUT_MS = 20_000;

export interface WhatsAppSender {
  /** True when messages actually leave; false in dry-run (demo) mode. */
  readonly live: boolean;
  sendText(to: string, body: string, ctx?: SendContext): Promise<SendResult>;
  sendTemplate(to: string, t: MetaTemplateRef, ctx?: SendContext): Promise<SendResult>;
}

export class CloudApiSender implements WhatsAppSender {
  readonly live = true;
  constructor(
    private phoneNumberId: string,
    private token: string,
  ) {}

  private async post(payload: object): Promise<SendResult> {
    let res: Response;
    try {
      res = await fetch(`${GRAPH_API}/${this.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (e) {
      throw new WhatsAppSendError("uncertain", `No answer from WhatsApp (${(e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message})`);
    }
    const text = await res.text().catch(() => "");
    if (res.status >= 400 && res.status < 500) throw new WhatsAppSendError("rejected", `WhatsApp refused it (${res.status}): ${text.slice(0, 300)}`);
    if (!res.ok) throw new WhatsAppSendError("uncertain", `WhatsApp server error (${res.status}): ${text.slice(0, 300)}`);
    let wamid: string | null = null;
    try {
      wamid = (JSON.parse(text) as { messages?: { id: string }[] }).messages?.[0]?.id ?? null;
    } catch {
      /* handled below */
    }
    if (!wamid) throw new WhatsAppSendError("uncertain", "WhatsApp answered without a message id");
    return { status: "sent", wamid };
  }

  sendText(to: string, body: string) {
    return this.post({ to: to.replace("+", ""), type: "text", text: { body, preview_url: false } });
  }

  sendTemplate(to: string, t: MetaTemplateRef) {
    // Template parameters may not contain newlines or tabs.
    return this.post({ to: to.replace("+", ""), type: "template", template: templatePayload(t) });
  }
}

/** The "template" part of a Cloud API send: header picture, then the body's variables. */
export function templatePayload(t: MetaTemplateRef) {
  // Template parameters may not contain newlines or tabs.
  const params = t.params.map((p, i) => ({
    type: "text",
    ...(t.paramNames?.[i] ? { parameter_name: t.paramNames[i] } : {}),
    text: p.replace(/\s+/g, " ").trim() || "-",
  }));
  const components: object[] = [];
  if (t.headerImage) components.push({ type: "header", parameters: [{ type: "image", image: { link: t.headerImage } }] });
  if (params.length) components.push({ type: "body", parameters: params });
  return { name: t.name, language: { code: t.language }, components };
}

/** Records what would have been sent. Used until WhatsApp is connected, and in tests. */
export class DryRunSender implements WhatsAppSender {
  readonly live = false;
  sent: { to: string; text?: string; template?: MetaTemplateRef; ctx?: SendContext }[] = [];
  async sendText(to: string, text: string, ctx?: SendContext): Promise<SendResult> {
    this.sent.push({ to, text, ctx });
    return { status: "dry_run", wamid: null };
  }
  async sendTemplate(to: string, template: MetaTemplateRef, ctx?: SendContext): Promise<SendResult> {
    this.sent.push({ to, template, ctx });
    return { status: "dry_run", wamid: null };
  }
}

export interface InboundMessage {
  id: string;
  from: string;
  name: string | null;
  text: string;
  timestamp: string;
  /** text for typed words and button taps; media for images, voice notes, documents and the like. */
  kind?: "text" | "media";
  /** Set when the buyer tapped a quick-reply button on a template (text is the button's label). */
  button?: { text: string; payload: string | null };
  /** Meta's id of the message this one answers (for a button tap: the template message). */
  contextWamid?: string | null;
}

type WaValue = {
  statuses?: {
    id: string;
    status: string;
    timestamp: string;
    recipient_id: string;
    errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
  }[];
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: {
    id: string;
    from: string;
    timestamp: string;
    type: string;
    text?: { body: string };
    button?: { text: string; payload?: string };
    context?: { id?: string };
    interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  }[];
};

/** Pulls buyer messages out of a WhatsApp webhook body (ignores delivery receipts). */
export function inboundMessages(body: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  const entries = (body as { entry?: { changes?: { field?: string; value?: WaValue }[] }[] })?.entry ?? [];
  for (const e of entries) {
    for (const c of e.changes ?? []) {
      if (c.field !== "messages" || !c.value?.messages) continue;
      const names = new Map((c.value.contacts ?? []).map((ct) => [ct.wa_id, ct.profile?.name ?? null]));
      for (const m of c.value.messages) {
        const text =
          m.text?.body ??
          m.button?.text ??
          m.interactive?.button_reply?.title ??
          m.interactive?.list_reply?.title ??
          `[${m.type} message]`;
        out.push({
          id: m.id,
          from: `+${m.from}`,
          name: names.get(m.from) ?? null,
          text,
          timestamp: new Date(Number(m.timestamp) * 1000).toISOString(),
          kind: m.text || m.button || m.interactive ? "text" : "media",
          ...(m.button ? { button: { text: m.button.text, payload: m.button.payload ?? null } } : {}),
          ...(m.interactive?.button_reply ? { button: { text: m.interactive.button_reply.title, payload: null } } : {}),
          ...(m.context?.id ? { contextWamid: m.context.id } : {}),
        });
      }
    }
  }
  return out;
}

/** Within Meta's 24-hour customer service window, free text is allowed. */
export function windowOpen(lastInboundAt: string | null, now = new Date()): boolean {
  return !!lastInboundAt && now.getTime() - new Date(lastInboundAt).getTime() < 24 * 3600_000;
}

export interface StatusUpdate {
  wamid: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: string;
  recipient: string;
  error: string | null;
}

/** Pulls delivery receipts (sent, delivered, read, failed) out of a WhatsApp webhook body. */
export function statusUpdates(body: unknown): StatusUpdate[] {
  const out: StatusUpdate[] = [];
  const entries = (body as { entry?: { changes?: { field?: string; value?: WaValue }[] }[] })?.entry ?? [];
  for (const e of entries) {
    for (const c of e.changes ?? []) {
      if (c.field !== "messages") continue;
      for (const st of c.value?.statuses ?? []) {
        if (!["sent", "delivered", "read", "failed"].includes(st.status)) continue;
        const err = st.errors?.[0];
        out.push({
          wamid: st.id,
          status: st.status as StatusUpdate["status"],
          timestamp: new Date(Number(st.timestamp) * 1000).toISOString(),
          recipient: `+${st.recipient_id}`,
          error: err ? [err.code, err.title, err.error_data?.details ?? err.message].filter(Boolean).join(" · ") : null,
        });
      }
    }
  }
  return out;
}

/**
 * A message copied from the WhatsApp Business app: either its old chat history (sent once, after
 * the number was connected) or a message Chetan just sent from the app on his phone (an "echo").
 * These are only stored on the lead's chat. They never create a lead and never trigger a reply.
 */
export interface AppMessage {
  id: string;
  /** The buyer's number, +91XXXXXXXXXX. */
  phone: string;
  direction: "in" | "out";
  text: string;
  timestamp: string;
  kind: "text" | "media";
}

type AppMsgRaw = {
  id?: string;
  from?: string;
  to?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string; filename?: string };
};

function appMessage(m: AppMsgRaw, buyer: string | undefined, direction: "in" | "out"): AppMessage | null {
  if (!m.id || !buyer || !m.timestamp) return null;
  const typed = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  const caption = m.image?.caption ?? m.video?.caption ?? m.document?.caption ?? m.document?.filename;
  const ts = new Date(Number(m.timestamp) * 1000);
  if (Number.isNaN(ts.getTime())) return null;
  return {
    id: m.id,
    phone: `+${buyer.replace(/^\+/, "")}`,
    direction,
    text: typed ?? (caption ? `[${m.type ?? "media"}] ${caption}` : `[${m.type ?? "unknown"} message]`),
    timestamp: ts.toISOString(),
    kind: typed !== undefined ? "text" : "media",
  };
}

/** Pulls Business-app messages (chat history and echoes) out of a WhatsApp webhook body. */
export function appMessages(body: unknown): AppMessage[] {
  const out: AppMessage[] = [];
  type Change = {
    field?: string;
    value?: {
      message_echoes?: AppMsgRaw[];
      history?: { threads?: { id?: string; messages?: AppMsgRaw[] }[] }[];
    };
  };
  const entries = (body as { entry?: { changes?: Change[] }[] })?.entry ?? [];
  for (const e of entries) {
    for (const c of e.changes ?? []) {
      if (c.field === "smb_message_echoes") {
        for (const m of c.value?.message_echoes ?? []) {
          const row = appMessage(m, m.to, "out");
          if (row) out.push(row);
        }
      } else if (c.field === "history") {
        for (const h of c.value?.history ?? []) {
          for (const t of h.threads ?? []) {
            for (const m of t.messages ?? []) {
              // In a history thread, the thread id is the buyer: anything from them is incoming.
              const row = appMessage(m, t.id, m.from === t.id ? "in" : "out");
              if (row) out.push(row);
            }
          }
        }
      }
    }
  }
  return out;
}
