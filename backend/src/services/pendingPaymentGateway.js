import flutterwave from "../utils/flutterwave.js";
import { getBachsCheckoutSession, getBachsPayment, getBachsSubscription } from "../utils/bachs.js";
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

// A hosted session may expire with a full, unpaid placeholder charge still attached.
function expiredUnpaid(payment, checkout, charge, expectedCustomer) {
  const expected = usdMinorUnits(payment.amount);
  const embedded = checkout.charge;
  const customers = [expectedCustomer, payment.metadata?.bachsCustomerId, ...[checkout, embedded, charge].flatMap(
    row => [row.customer?.customer_id, row.customer?.id, row.customer_id]
  )].filter(Boolean);
  const consistent = (value, actual) => value == null || value === actual;
  const unpaid = row => row.status === "incomplete" && row.subscription_id == null &&
    row.subscription == null && !row.refunds?.length &&
    !(row.status_history || []).some(event => ["paid", "succeeded", "successful", "processing"].includes(String(event?.status ?? event).toLowerCase())) &&
    usdMinorUnits(row.amount) === expected && usdMinorUnits(row.amount_paid) === 0 &&
    usdMinorUnits(row.amount_remaining) === expected && row.currency === payment.currency;
  return !payment.metadata?.discountCheckoutAttemptId && !payment.metadata?.upgradeRequest && !payment.metadata?.introRenewalRef &&
    expected > 0 && checkout.status === "expired" && checkout.payment_status === "requires_payment_method" &&
    checkout.subscription == null && checkout.subscription_id == null && !payment.metadata?.bachsSubscriptionId &&
    !payment.paidAt && !payment.transactionId && checkout.currency === payment.currency &&
    usdMinorUnits(checkout.amount) === expected && new Set(customers).size <= 1 &&
    [embedded, charge].every(row => [row.charge_id, row.payment_id, row.id].filter(Boolean)
      .every(id => id === (charge.id ?? charge.payment_id))) &&
    consistent(embedded.reference, payment.txRef) && consistent(embedded.checkout_id, payment.providerCheckoutId) &&
    (embedded.status == null || unpaid(embedded)) && unpaid(charge);
}

// Only a fully correlated subscription may supply Standard billing identifiers.
async function verifyStandardBachsIdentity(payment, checkout, charge) {
  const role = payment.employer ? "employer" : "talent";
  const accountId = payment[role];
  const subscriptionIds = [charge.subscription_id, checkout.subscription_id,
    checkout.subscription?.subscription_id, checkout.subscription?.id].filter(Boolean);
  const subscriptionId = subscriptionIds[0];
  const customerId = checkout.customer?.customer_id ?? checkout.customer?.id;
  const productId = payment.metadata?.providerProductId;
  const cart = checkout.product_cart ?? checkout.products ?? charge.line_items;
  const chargeId = charge.id ?? charge.payment_id;
  if (!accountId || payment.provider !== "bachs" || payment.type !== "subscription" ||
      payment.metadata?.discountCheckoutAttemptId ||
      (payment.metadata?.upgradeRequest && charge.billing_reason !== "subscription_create") ||
      !subscriptionId || !customerId || !productId || !chargeId ||
      new Set(subscriptionIds).size !== 1 ||
      (payment.metadata?.bachsSubscriptionId && payment.metadata.bachsSubscriptionId !== subscriptionId) ||
      (charge.billing_reason && charge.billing_reason !== "subscription_create") ||
      [charge.customer_id, charge.customer?.customer_id, charge.customer?.id, payment.metadata?.bachsCustomerId]
        .some(id => id && id !== customerId) ||
      (payment.transactionId && payment.transactionId !== chargeId) ||
      checkout.checkout_id !== payment.providerCheckoutId || checkout.reference !== payment.txRef ||
      charge.checkout_id !== payment.providerCheckoutId || charge.reference !== payment.txRef ||
      checkout.status !== "completed" || charge.status !== "succeeded" ||
      charge.currency !== payment.currency || usdMinorUnits(charge.amount_paid) !== usdMinorUnits(payment.amount) ||
      usdMinorUnits(charge.amount_remaining) !== 0 ||
      cart?.length !== 1 || cart[0]?.product_id !== productId) return null;

  const remote = await getBachsSubscription(subscriptionId);
  if (remote.id !== subscriptionId || remote.customer?.customer_id !== customerId ||
      (remote.product?.id ?? remote.product_id) !== productId ||
      remote.metadata?.checkout_id !== payment.providerCheckoutId ||
      remote.metadata?.accountId !== String(accountId) || remote.metadata?.txRef !== payment.txRef ||
      (remote.metadata.role && remote.metadata.role !== role) ||
      (remote.metadata.plan && remote.metadata.plan !== payment.plan) ||
      remote.currency !== payment.currency || usdMinorUnits(remote.amount) !== usdMinorUnits(payment.amount) ||
      remote.billing_cycle?.interval !== "month" || Number(remote.billing_cycle.frequency) !== 1 ||
      Number(remote.quantity) !== 1) return null;
  return { providerSubscriptionId: subscriptionId, providerCustomerId: customerId, providerProductId: productId };
}

export async function readBachsPendingPayment(payment, checkoutUrl, { expectedCustomer, switching = false, verifyStandardIdentity = false } = {}) {
  if (!payment.providerCheckoutId) return { status: "unconfirmed" };
  const checkout = await getBachsCheckoutSession(payment.providerCheckoutId);
  if (checkout?.checkout_id !== payment.providerCheckoutId || checkout.reference !== payment.txRef) return { status: "unconfirmed" };
  if (switching && (checkout.status === "failed" || checkout.subscription_id || (checkout.currency && checkout.currency !== payment.currency) ||
      (expectedCustomer && (checkout.customer?.customer_id ?? checkout.customer?.id) &&
       (checkout.customer.customer_id ?? checkout.customer.id) !== expectedCustomer))) return { status: "unconfirmed" };
  const terminal = ["expired", "cancelled", "canceled", "failed"].includes(checkout.status) && checkout.subscription == null;
  const open = checkout.status === "open" && checkout.subscription == null;
  const link = checkout.checkout_url ?? checkoutUrl;
  const expiry = typeof checkout.expires_at === "string" ? Date.parse(checkout.expires_at) : NaN;
  // Expiration limits navigation. It does not establish the collection outcome.
  const initialized = open && isIntroCheckoutUrl("bachs", link);
  const resumable = initialized && expiry > Date.now();
  const openCheckout = {
    status: "open", checkoutUrl: link, initialized,
    expiresAt: Number.isFinite(expiry) ? new Date(expiry).toISOString() : undefined,
  };
  if (checkout.charge) {
    const chargeId = checkout.charge.charge_id ?? checkout.charge.payment_id ?? checkout.charge.id;
    if (!chargeId) return { status: "processing", initialized };
    const charge = await getBachsPayment(chargeId);
    if ((charge.id ?? charge.payment_id) !== chargeId || charge.checkout_id !== checkout.checkout_id ||
        charge.reference !== payment.txRef) return { status: "unconfirmed" };
    const status = charge.status?.toLowerCase();
    if (expiredUnpaid(payment, checkout, charge, expectedCustomer)) return { status: "closed", outcome: "expired" };
    if (usdMinorUnits(charge.amount_paid) === 0) {
      if (switching && terminal && (charge.subscription_id || charge.subscription ||
          charge.currency !== payment.currency || usdMinorUnits(charge.amount) !== usdMinorUnits(payment.amount) ||
          usdMinorUnits(charge.amount_remaining) !== usdMinorUnits(payment.amount) ||
          [checkout.charge.status, charge.status].some(status => status && !["failed", "expired", "cancelled", "canceled"].includes(status)) ||
          new Set([expectedCustomer, payment.metadata?.bachsCustomerId, checkout.customer?.customer_id ?? checkout.customer?.id,
            charge.customer?.customer_id ?? charge.customer?.id ?? charge.customer_id].filter(Boolean)).size > 1)) return { status: "unconfirmed" };
      if (terminal && ["failed", "expired", "cancelled", "canceled"].includes(status) &&
          [null, "failed", "canceled"].includes(checkout.payment_status)) return { status: "closed", outcome: checkout.status };
      // Sandbox also creates an unpaid payment record as soon as a checkout opens.
      if (open && ["open", "created", "failed", "expired", "cancelled"].includes(status) &&
          [null, "failed", "requires_payment_method"].includes(checkout.payment_status)) {
        return { ...(resumable ? openCheckout : { status: "unconfirmed", initialized }),
          failedCharge: status === "failed" ? chargeId : undefined };
      }
    }
    if (status !== "succeeded" || checkout.status !== "completed") return { status: "processing", initialized };
    const amount = usdMinorUnits(charge.amount);
    if (amount === null || usdMinorUnits(charge.amount_paid) !== amount || usdMinorUnits(charge.amount_remaining) !== 0) {
      return { status: "unconfirmed" };
    }
    const standard = payment.type === "subscription" && (payment.employer || verifyStandardIdentity);
    // Collection verification remains valid if subscription identity cannot yet be established.
    const identity = standard ? await verifyStandardBachsIdentity(payment, checkout, charge).catch(() => null) : null;
    return { status: "successful", initialized: true, transaction: {
      provider: "bachs", id: chargeId, tx_ref: charge.reference, checkoutId: checkout.checkout_id,
      status: "successful", amount: charge.amount, currency: charge.currency,
      providerSubscriptionId: standard ? identity?.providerSubscriptionId : checkout.subscription?.subscription_id ?? checkout.subscription?.id,
      productCart: checkout.product_cart ?? checkout.products ?? charge.line_items,
      providerCustomerId: standard ? identity?.providerCustomerId : checkout.customer?.customer_id ?? checkout.customer?.id,
    } };
  }
  if (terminal && [null, "canceled", "failed", "requires_payment_method"].includes(checkout.payment_status)) return { status: "closed", outcome: checkout.status };
  if (initialized && [null, "requires_payment_method"].includes(checkout.payment_status)) {
    return resumable ? openCheckout : { status: "unconfirmed", initialized };
  }
  return { status: "processing", initialized };
}
