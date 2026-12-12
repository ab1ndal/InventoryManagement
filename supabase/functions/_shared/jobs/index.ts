// Dispatch table for order_jobs kinds. Each handler module is owned by one slice:
//   emails.ts            -> email_confirmed, email_shop, email_shipped, email_delivered,
//                           email_ready_for_pickup (Pay slice; pickup)
//   refund_notify.ts     -> refund_notify:<refund id>[:initiated|:completed] (Refunds slice)
//   auto_refund.ts       -> auto_refund:<AUTO- refund id> (confirm.ts refunds, retried until accepted)
//   auto_refund_alert.ts -> auto_refund_alert:<key> (shop email about an automatic refund)
import type { JobHandler } from "./types.ts";
import * as emails from "./emails.ts";
import * as refundNotify from "./refund_notify.ts";
import * as autoRefund from "./auto_refund.ts";
import * as autoRefundAlert from "./auto_refund_alert.ts";

export function handlerFor(kind: string): JobHandler | null {
  const base = kind.split(":")[0];
  switch (base) {
    case "email_confirmed":
    case "email_shop":
    case "email_shipped":
    case "email_delivered":
    case "email_ready_for_pickup":
      return emails.handle;
    case "refund_notify":
      return refundNotify.handle;
    case "auto_refund":
      return autoRefund.handle;
    case "auto_refund_alert":
      return autoRefundAlert.handle;
    default:
      return null;
  }
}
