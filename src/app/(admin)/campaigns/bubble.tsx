import type { CampaignStatus } from "@/lib/types";

export const CAMPAIGN_STATUS: Record<CampaignStatus, string> = {
  draft: "Not sent yet",
  owner_copy: "Your copy sent",
  sending: "Partly sent",
  sent: "Sent",
  cancelled: "Cancelled",
};

/** How a template message looks in WhatsApp: picture, text, footer and buttons. */
export function WhatsAppBubble({ image, text, buttons, footer }: { image: string | null; text: string; buttons: string[]; footer?: string | null }) {
  return (
    <div className="rounded-xl border border-line bg-[#efe7dc] p-3">
      <div className="max-w-[340px] rounded-lg bg-white p-1 shadow-[0_1px_0.5px_rgba(0,0,0,0.13)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image && <img src={image.replace(/^https?:\/\/[^/]+/, "")} alt="Template picture" className="block w-full rounded-md" />}
        <p className="px-2 pt-2 pb-1 text-[14px] whitespace-pre-line text-[#111b21]">{text}</p>
        {footer && <p className="px-2 pb-1.5 text-[12px] text-[#667781]">{footer}</p>}
        {buttons.map((b) => (
          <div key={b} className="border-t border-[#e2ddd5] py-2 text-center text-[14px] font-medium text-[#027eb5]">
            {b}
          </div>
        ))}
      </div>
    </div>
  );
}
