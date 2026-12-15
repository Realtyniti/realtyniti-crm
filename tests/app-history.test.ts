import { describe, expect, it } from "vitest";
import { appMessages } from "@/lib/whatsapp";
import { saveAppMessage } from "@/lib/app-history";
import { MemoryStore } from "@/lib/store/memory";

const body = {
  entry: [
    {
      changes: [
        {
          field: "history",
          value: {
            history: [
              {
                metadata: { phase: 0, chunk_order: 1, progress: 100 },
                threads: [
                  {
                    id: "919811122233",
                    messages: [
                      { id: "h1", from: "919811122233", timestamp: "1734000000", type: "text", text: { body: "Is the 2BHK available?" } },
                      { id: "h2", from: "918595937880", timestamp: "1734000060", type: "text", text: { body: "Yes, when can you visit?" } },
                      { id: "h3", from: "919811122233", timestamp: "1734000120", type: "image", image: { caption: "floor plan" } },
                    ],
                  },
                ],
              },
            ],
          },
        },
        {
          field: "smb_message_echoes",
          value: {
            message_echoes: [
              { id: "e1", from: "918595937880", to: "919811122233", timestamp: "1734000200", type: "text", text: { body: "See you at 5" } },
            ],
          },
        },
      ],
    },
  ],
};

describe("Business app history and echoes", () => {
  it("parses history threads and echoes with the right direction", () => {
    const msgs = appMessages(body);
    expect(msgs.map((m) => [m.id, m.direction, m.phone])).toEqual([
      ["h1", "in", "+919811122233"],
      ["h2", "out", "+919811122233"],
      ["h3", "in", "+919811122233"],
      ["e1", "out", "+919811122233"],
    ]);
    expect(msgs[2]).toMatchObject({ kind: "media", text: "[image] floor plan" });
    expect(msgs[0].timestamp).toBe(new Date(1734000000 * 1000).toISOString());
  });

  it("ignores normal inbound messages and broken entries", () => {
    expect(appMessages({ entry: [{ changes: [{ field: "messages", value: { messages: [{ id: "x" }] } }] }] })).toEqual([]);
    expect(appMessages({ entry: [{ changes: [{ field: "history", value: { history: [{ threads: [{ messages: [{ id: "y" }] }] }] } }] }] })).toEqual([]);
    expect(appMessages(null)).toEqual([]);
  });

  it("stores messages once, without creating a lead", async () => {
    const store = new MemoryStore();
    const [first] = appMessages(body);
    expect(await saveAppMessage(store, first)).toBe(true);
    expect(await saveAppMessage(store, first)).toBe(false);
    expect(await store.findLeadByPhone("+919811122233")).toBeNull();
    const saved = await store.findWaMessage({ wamid: "h1" });
    expect(saved).toMatchObject({ lead_id: null, direction: "in", status: "received", actor: "buyer", automated: false });
  });
});
