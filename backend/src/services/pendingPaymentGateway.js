import flutterwave from "../utils/flutterwave.js";
import { getBachsCheckoutSession, getBachsPayment } from "../utils/bachs.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";
import { isFlutterwaveHostedCheckoutUrl } from "./discountCheckoutGateway.js";
import { isIntroCheckoutUrl } from "./introProviders.js";

const request = { timeout: 12_000, maxRedirects: 0 };

export const flutterwaveLinkExpiry = () => new Date(Date.now() + 10 * 60_000);

export async function readFlutterwavePendingPayment({ txRef, checkoutUrl, expiresAt, cardOnly, verifyRejection = false }) {
  const { data } = await flutterwave.get("/transactions", { ...request, params: { tx_ref: txRef, page: 1 } });
  const rows = data?.data;
  const page = data?.meta?.page_info;
  if (data?.status !== "success" || !Array.isArray(rows) || page?.total !== rows.length ||
      rows.some(row => row.tx_ref !== txRef)) return { status: "unconfirmed" };

  const successful = rows.find(row => row.status === "successful");
  if (successful) {
    if (!/^\d{1,20}$/.test(String(successful.id))) return { status: "unconfirmed" };
    const response = await flutterwave.get(`/transactions/${successful.id}/verify`, request);
    const transaction = response.data?.data;
    if (response.data?.status === "success" && transaction?.status === "successful" &&
        transaction.tx_ref === txRef && String(transaction.id) === String(successful.id)) {
      return { status: "successful", transaction };
    }
    return { status: "unconfirmed" };
  }
  if (rows.some(row => !["failed", "cancelled"].includes(row.status))) return { status: "processing" };
  if (verifyRejection) return { status: "unpaid" };
  if (!isFlutterwaveHostedCheckoutUrl(checkoutUrl)) return { status: "unconfirmed" };
  if (!expiresAt || !Number.isFinite(new Date(expiresAt).getTime())) return { status: "unconfirmed" };
  if (new Date(expiresAt) > new Date()) return { status: "open", checkoutUrl };
  // Only close card-only sessions with an explicit link expiration. Older
  // checkouts may have outstanding asynchronous collection methods.
  if (!cardOnly || rows.some(row => row.payment_type !== "card")) return { status: "unconfirmed" };
  const disabled = await flutterwave.post("/payments/link/disable", { link: checkoutUrl }, {
    ...request, validateStatus: status => status === 200 || status === 400,
  });
  if (!(disabled.data?.status === "success" ||
      (disabled.status === 400 && disabled.data?.message === "This payment link is currently inactive"))) return { status: "unconfirmed" };
  // Check after disabling so a concurrent collection can win over expiry.
  const after = await flutterwave.get("/transactions", { ...request, params: { tx_ref: txRef, page: 1 } });
  const finalRows = after.data?.data;
  if (after.data?.status !== "success" || !Array.isArray(finalRows) ||
      after.data?.meta?.page_info?.total !== finalRows.length) return { status: "unconfirmed" };
  if (finalRows.some(row => row.tx_ref !== txRef || row.payment_type !== "card" ||
      !["failed", "cancelled"].includes(row.status))) return { status: "processing" };
  return { status: "closed", evidenceId: `flutterwave:${new URL(checkoutUrl).pathname.split("/").filter(Boolean).at(-1)}` };
}

export async function readBachsPendingPayment(payment, checkoutUrl) {
  if (!payment.providerCheckoutId) return { status: "unconfirmed" };
  const checkout = await getBachsCheckoutSession(payment.providerCheckoutId);
  if (checkout?.checkout_id !== payment.providerCheckoutId || checkout.reference !== payment.txRef) return { status: "unconfirmed" };
  const terminal = ["expired", "cancelled", "canceled", "failed"].includes(checkout.status) && checkout.subscription == null;
  const open = checkout.status === "open" && checkout.subscription == null;
  const link = checkout.checkout_url ?? checkoutUrl;
  const resumable = open && isIntroCheckoutUrl("bachs", link);
  if (checkout.charge) {
    const chargeId = checkout.charge.charge_id ?? checkout.charge.payment_id ?? checkout.charge.id;
    if (!chargeId) return { status: "processing" };
    const charge = await getBachsPayment(chargeId);
    if ((charge.id ?? charge.payment_id) !== chargeId || charge.checkout_id !== checkout.checkout_id ||
        charge.reference !== payment.txRef) return { status: "unconfirmed" };
    const status = charge.status?.toLowerCase();
    if (usdMinorUnits(charge.amount_paid) === 0) {
      if (terminal && ["failed", "expired", "cancelled", "canceled"].includes(status) &&
          [null, "failed", "canceled"].includes(checkout.payment_status)) return { status: "closed", outcome: checkout.status };
      // Sandbox also creates an unpaid payment record as soon as a checkout opens.
      if (open && ["open", "created", "failed", "expired", "cancelled"].includes(status) &&
          [null, "failed", "requires_payment_method"].includes(checkout.payment_status)) {
        return { ...(resumable ? { status: "open", checkoutUrl: link } : { status: "unconfirmed" }),
          failedCharge: status === "failed" ? chargeId : undefined };
      }
    }
    if (status !== "succeeded" || checkout.status !== "completed") return { status: "processing" };
    const amount = usdMinorUnits(charge.amount);
    if (amount === null || usdMinorUnits(charge.amount_paid) !== amount || usdMinorUnits(charge.amount_remaining) !== 0) {
      return { status: "unconfirmed" };
    }
    return { status: "successful", transaction: {
      provider: "bachs", id: chargeId, tx_ref: charge.reference, checkoutId: checkout.checkout_id,
      status: "successful", amount: charge.amount, currency: charge.currency,
      providerSubscriptionId: checkout.subscription?.subscription_id ?? checkout.subscription?.id,
      productCart: checkout.product_cart ?? checkout.products ?? charge.line_items,
      providerCustomerId: checkout.customer?.customer_id ?? checkout.customer?.id,
    } };
  }
  if (terminal && [null, "canceled", "failed", "requires_payment_method"].includes(checkout.payment_status)) return { status: "closed", outcome: checkout.status };
  if (resumable && [null, "requires_payment_method"].includes(checkout.payment_status)) {
    return { status: "open", checkoutUrl: link };
  }
  return { status: "processing" };
}
