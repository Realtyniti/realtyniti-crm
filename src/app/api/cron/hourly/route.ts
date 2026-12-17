import { NextResponse } from "next/server";
import { catcherConfig } from "@/lib/catcher-config";
import { sweepStuckSends } from "@/lib/catcher";
import { runScheduledCampaigns } from "@/lib/campaigns";
import { runFollowUpClock } from "@/lib/followup-clock";
import { getStore } from "@/lib/store";
import { sendDueReminders } from "@/lib/visits";

// A scheduled campaign can take a few minutes to reach every customer.
export const maxDuration = 300;

/**
 * Hourly jobs: site-visit reminders, the Follow-up Clock and scheduled campaigns. Called by Supabase
 * pg_cron, since Vercel's free plan only runs daily crons.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  const store = getStore();
  const cfg = catcherConfig();
  const reminders = await sendDueReminders(store, cfg);
  const followups = await runFollowUpClock(store, cfg);
  // Sends that never got a recorded answer become "uncertain" and go to Chetan for review.
  const uncertain = await sweepStuckSends(store, cfg);
  // Last, so a long campaign never delays the reminders and follow-ups.
  const campaigns = await runScheduledCampaigns(store, cfg.sender);
  return NextResponse.json({ reminders, followups, uncertain, campaigns });
}
