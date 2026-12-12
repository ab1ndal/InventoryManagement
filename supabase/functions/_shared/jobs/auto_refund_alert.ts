// auto_refund_alert:<key> jobs: one shop email per automatic-refund problem, queued by
// auto_refund.ts through online_auto_refund_alert (the key makes it once per problem).
// The email must reach someone, so a missing shop inbox or an unsent mail throws and run-jobs retries.
import type { JobContext, Mailer, OrderJob } from "./types.ts";
import { logEvent } from "../context.ts";

export function alertEmail(d: Record<string, unknown>, siteUrl: string): { subject: string; text: string } {
  const ref = String(d.order_ref ?? "?");
  const money = `₹${d.amount} (Cashfree payment ${d.cf_payment_id}, reason: ${d.reason})`;
  const lines: string[] = [];
  switch (d.alert) {
    case "refund_dead":
      lines.push(
        `Cashfree ${d.refund_status} automatic refund ${d.refund_id} of ${money}.`,
        d.next_refund_id
          ? `It is being sent again as ${d.next_refund_id}. Check it reaches the shopper.`
          : "No automatic retries are left: refund it manually from the Cashfree dashboard.",
      );
      break;
    case "refund_failing":
      lines.push(
        `Automatic refund ${d.refund_id} of ${money} has failed ${d.attempts} times and keeps retrying every hour.`,
        `Last error: ${d.error}`,
        "Check the Cashfree dashboard; refund it by hand if Cashfree keeps refusing.",
      );
      break;
    case "payment_confirmed_order":
      lines.push(
        `Automatic refund ${d.refund_id} of ${money} was NOT sent: that payment confirmed the order.`,
        "Check the order and the Cashfree dashboard by hand.",
      );
      break;
    case "refund_capped":
      lines.push(
        `Cashfree refused automatic refund ${d.refund_id} of ${money}: ${d.error}`,
        `Cashfree shows ₹${d.refunded_total} already refunded on that payment, less than the amount. It will not be retried.`,
        "Check the Cashfree dashboard and refund the rest by hand if it is owed.",
      );
      break;
    case "refund_stuck":
      lines.push(
        `Refund ${d.refund_id} for ${money} is still ${d.refund_status} at Cashfree more than a day after it was owed (since ${d.since}).`,
        "Check the Cashfree dashboard; contact Cashfree support if it does not move. This email is sent once.",
      );
      break;
    default:
      lines.push(`Automatic refund problem: ${JSON.stringify(d)}`);
  }
  return {
    subject: `Automatic refund needs attention: ${ref}`,
    text: [`Order ${ref}.`, "", ...lines, "", `${siteUrl}/admin/online-orders`].join("\n"),
  };
}

export async function sendAlert(ctx: { mailer: Mailer; env: JobContext["env"] }, job: OrderJob): Promise<void> {
  if (!ctx.env.shopEmail) throw new Error("auto_refund_alert: shop email (GMAIL_USER) is not set");
  const mail = alertEmail(job.data ?? {}, ctx.env.siteUrl);
  const res = await ctx.mailer.send({ to: ctx.env.shopEmail, ...mail });
  if ((res as { sent?: unknown } | null)?.sent === false) {
    throw new Error(`auto_refund_alert: mail not sent (${(res as { reason?: unknown }).reason ?? "unknown"})`);
  }
  logEvent("info", "auto_refund_alert_sent", { jobId: job.id, kind: job.kind });
}

export function handle(ctx: JobContext, job: OrderJob): Promise<void> {
  return sendAlert(ctx, job);
}
