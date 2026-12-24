import axios from "axios";
import flutterwave from "../utils/flutterwave.js";
import {
  retryBachsNetworkRequest, createBachsCheckoutSession, createBachsCustomer, getBachsFeePreference, createBachsSavedCardCharge, getBachsCheckoutSession, getBachsPayment, getBachsSubscription, findBachsSubscriptionsForCheckout,
} from "../utils/bachs.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";
import { isFlutterwaveHostedCheckoutUrl } from "./discountCheckoutGateway.js";

export const introProvider = record => record?.provider ?? "flutterwave";
export const introMerchantFor = (configured, provider) =>
  configured?.[provider] ?? (configured && introProvider(configured) === provider ? configured : undefined);

export function isIntroCheckoutUrl(provider, value) {
  if (provider === "flutterwave") return isFlutterwaveHostedCheckoutUrl(value);
  try {
    const url = new URL(value);
    const validOrigin = url.origin === "https://checkout.bachs.io" ||
      (url.origin === "https://sandbox-checkout.bachs.io" && process.env.BACHS_API_KEY?.trim().startsWith("sk_sandbox_"));
    return provider === "bachs" && validOrigin &&
      !url.username && !url.password && url.pathname.startsWith("/c/");
  } catch { return false; }
}

// The receipt itemizes the fee. Only the signed collection identifies a customer surcharge.
function processingFeeMinor(payment) {
  const fees = payment.fees;
  if (fees?.currency !== "USD" || !Array.isArray(fees.breakdown) || payment.merchant_bears_cost === true ||
      payment.fee_paid_by === "platform") return null;
  const fee = usdMinorUnits(fees.amount);
  if (!fee || (payment.fee_usd != null && usdMinorUnits(payment.fee_usd) !== fee)) return null;
  let total = 0;
  for (const item of fees.breakdown) {
    const amount = usdMinorUnits(item?.amount);
    if (item?.type !== "processing" || amount === null) return null;
    total += amount;
  }
  return total === fee ? fee : null;
}

function asBachsPayment(payment, id) {
  if (!payment || (payment.id ?? payment.payment_id) !== id || !payment.reference ||
      !["CARD", "USD_CARD"].includes(String(payment.payment_method).toUpperCase())) return null;
  const status = payment.status?.toLowerCase();
  if (status !== "succeeded" && status !== "failed") return null;
  const amount = usdMinorUnits(payment.amount);
  if (amount === null ||
      (status === "succeeded" && (usdMinorUnits(payment.amount_paid) !== amount || usdMinorUnits(payment.amount_remaining) !== 0)) ||
      (status === "failed" && usdMinorUnits(payment.amount_paid) !== 0)) return null;
  return {
    provider: "bachs", id, tx_ref: payment.reference, status: status === "succeeded" ? "successful" : "failed",
    processingFeeMinor: processingFeeMinor(payment),
    currency: payment.currency, amount: payment.amount, checkoutId: payment.checkout_id, payment_type: "card", declineCode: payment.substatus,
  };
}

export async function verifyBachsIntroPayment(id) {
  if (typeof id !== "string" || !id) return null;
  return asBachsPayment(await getBachsPayment(id), id);
}

// verifyAgreement must establish that the method was saved by this checkout,
// and belongs to the customer bound to this attempt.
export function createBachsIntroMerchant({
  verifyAgreement, resolveChargeId, automaticRenewalConfirmed,
  noChargeCardSetupConfirmed, nativeTalentProductId, talentFeeProductId, nativeEmployerProducts, employerFeeProductId, isRetryableDecline = () => false,
}) {
  return {
    provider: "bachs", noChargeCardSetupConfirmed, nativeTalentProductId, talentFeeProductId,
    nativeEmployerProducts, employerFeeProductId,
    automaticRenewalConfirmed: automaticRenewalConfirmed === true && typeof verifyAgreement === "function",
    checkout: {
      async start({ txRef, email, redirectUrl, terms, bindCustomer, bachsTrialProductId }) {
        if (terms.role === "talent") {
          if (!talentFeeProductId || !nativeTalentProductId || nativeTalentProductId !== bachsTrialProductId ||
              await getBachsFeePreference() !== "org_pays") return { state: "rejected" };
          return startPaidIntro({ txRef, email, redirectUrl, terms, bachsTrialProductId, feeProductId: talentFeeProductId });
        }
        if (terms.role === "employer" && bachsTrialProductId && employerFeeProductId) {
          if (nativeEmployerProducts?.[terms.renewalPlan] !== bachsTrialProductId) return { state: "rejected" };
          return startPaidIntro({ txRef, email, redirectUrl, terms, bachsTrialProductId, feeProductId: employerFeeProductId });
        }
        const customer = await createBachsCustomer({ email, metadata: { intro_ref: txRef } }, `${txRef}-customer`);
        if (!customer?.customer_id) return { state: "unconfirmed" };
        if (!await bindCustomer(customer.customer_id)) return { state: "rejected" };
        const cancelUrl = new URL(redirectUrl);
        cancelUrl.searchParams.set("cancelled", "1");
        const checkout = await createBachsCheckoutSession({
          customer: { customer_id: customer.customer_id },
          reference: txRef, payment_method_types: ["USD_CARD"],
          ...(bachsTrialProductId
            ? { product_cart: [{ product_id: bachsTrialProductId, quantity: 1 }], billing_currency: "USD" }
            : { save_payment_method: true, ...(terms.initialMinor ? {
              pricing: { currency: "USD", amount: (terms.initialMinor / 100).toFixed(2) },
            } : {}) }),
          ...(!(process.env.BACHS_API_KEY?.startsWith("sk_sandbox_") &&
            ["localhost", "127.0.0.1", "[::1]"].includes(cancelUrl.hostname)) &&
            { success_url: redirectUrl, cancel_url: cancelUrl.href }),
        }, { idempotencyKey: `${txRef}-checkout` });
        return { state: "ready", checkoutUrl: checkout.checkout_url, providerCheckoutId: checkout.checkout_id };
      },
      async verify({ attempt, savedEvidence, bindCustomer }) {
        const checkout = await getBachsCheckoutSession(attempt.providerCheckoutId);
        if (checkout?.checkout_id !== attempt.providerCheckoutId || checkout.reference !== attempt._id) return null;
        if (["cancelled", "expired"].includes(checkout.status) &&
            checkout.charge == null && checkout.subscription == null &&
            ([null, "canceled"].includes(checkout.payment_status) ||
              attempt.bachsTrialProductId && checkout.payment_status === "requires_payment_method")) return { status: "closed", outcome: checkout.status };
        if (attempt.bachsTrialProductId) {
          if (checkout.status !== "completed") return null;
          if (attempt.role === "employer" || attempt.bachsIntroFeeProductId) {
            return verifyPaidIntro({ checkout, attempt, verifyAgreement, savedEvidence, bindCustomer });
          }
          return verifyBachsNativeTrial({ checkout, attempt, verifyAgreement, savedEvidence });
        }
        const setup = attempt.role === "talent";
        if (checkout.status !== "completed" || checkout.subscription != null || checkout.recurring != null ||
            (checkout.mode && checkout.mode !== (setup ? "setup" : "payment")) || typeof verifyAgreement !== "function") return null;
        const paymentId = checkout.charge?.charge_id ?? checkout.charge?.id;
        const payment = setup ? null : await verifyBachsIntroPayment(paymentId);
        if (setup ? checkout.charge != null || usdMinorUnits(checkout.amount) !== 0 :
            !payment || payment.tx_ref !== attempt._id || payment.checkoutId !== checkout.checkout_id) return null;
        const receipt = setup ? { provider: "bachs", id: checkout.checkout_id, tx_ref: checkout.reference,
          status: "successful", currency: "USD", amount: 0, payment_type: "card", checkoutId: checkout.checkout_id } : payment;
        if (!setup && (payment.status !== "successful" || payment.currency !== "USD" ||
            usdMinorUnits(payment.amount) !== attempt.consent.initialMinor)) return payment;
        const agreement = await verifyAgreement({ checkout, payment, savedEvidence, attempt });
        if (agreement?.unavailable === true) return receipt;
        if (!agreement || agreement.customerId !== (checkout.customer?.customer_id ?? checkout.customer?.id) ||
            !agreement.paymentMethodId) return null;
        return { ...receipt, agreement: { customerId: agreement.customerId, paymentMethodId: agreement.paymentMethodId } };
      },
    },
    renewals: {
      getFeePreference: getBachsFeePreference,
      async submit({ txRef, agreement, amount, currency }) {
        if (!agreement?.customerId || !agreement?.paymentMethodId) throw new Error("Missing verified Bachs agreement");
        const charge = await createBachsSavedCardCharge({
          customer: agreement.customerId, payment_method: agreement.paymentMethodId,
          amount: amount.toFixed(2), currency, reference: txRef,
        }, txRef);
        return { providerChargeId: charge?.payment_id ?? charge?.id };
      },
      async lookup(txRef, { providerChargeId } = {}) {
        const id = providerChargeId ?? await resolveChargeId?.(txRef);
        const payment = id ? await verifyBachsIntroPayment(id) : null;
        return payment?.tx_ref === txRef ? payment : null;
      },
      isRetryableDecline,
    },
  };
}

export function createFlutterwaveIntroMerchant({
  cardSetup, cardIdentity, cardIdentityKey, merchantCountry, automaticRenewalConfirmed, noChargeCardSetupConfirmed,
  crossAccountIdentityConfirmed, isRetryableDecline = () => false,
}) {
  return {
    provider: "flutterwave", cardSetup, cardIdentity, cardIdentityKey, crossAccountIdentityConfirmed,
    automaticRenewalConfirmed: automaticRenewalConfirmed === true && /^[A-Z]{2}$/.test(merchantCountry || ""),
    noChargeCardSetupConfirmed: noChargeCardSetupConfirmed === true && typeof cardSetup?.getAgreement === "function",
    renewals: {
      async submit({ txRef, role, sourceTransactionId, sourceKind, amount, currency }) {
        let agreement;
        if (sourceKind === "card_setup") {
          agreement = await cardSetup?.getAgreement?.(sourceTransactionId);
        } else {
          if (!/^\d{1,20}$/.test(sourceTransactionId)) throw new Error("Invalid Flutterwave source receipt");
          const receipt = (await flutterwave.get(`/transactions/${sourceTransactionId}/verify`)).data?.data;
          if (String(receipt?.id) === sourceTransactionId && receipt.status === "successful" && receipt.payment_type === "card") {
            agreement = { token: receipt.card?.token, email: receipt.customer?.email };
          }
        }
        if (!agreement?.token || !agreement.email) throw new Error("Missing verified Flutterwave agreement");
        const path = role === "talent" ? "/api/payments/callback" : "/api/payments/employer/payment/callback";
        const response = await flutterwave.post("/tokenized-charges", {
          token: agreement.token, email: agreement.email, amount, currency, tx_ref: txRef,
          country: merchantCountry, redirect_url: new URL(path, process.env.BACKEND_URL).href,
          narration: "QNDUIT subscription renewal",
        });
        return { providerChargeId: response.data?.data?.id };
      },
      async lookup(txRef) {
        const result = await flutterwave.get("/transactions/verify_by_reference", { params: { tx_ref: txRef } });
        const receipt = result.data?.data;
        return receipt?.tx_ref === txRef ? receipt : null;
      },
      isRetryableDecline,
    },
  };
}

async function verifyBachsNativeTrial({ checkout, attempt, verifyAgreement, savedEvidence }) {
  const blocked = field => ({ status: "awaiting_evidence", field });
  if (checkout.mode !== "subscription") return blocked("checkout.mode");
  if (!["no_payment_required", "succeeded"].includes(checkout.payment_status)) return blocked("checkout.payment_status");
  if (checkout.currency !== "USD") return blocked("checkout.currency");
  if (checkout.amount == null || usdMinorUnits(checkout.amount) !== 0) return blocked("checkout.amount");
  if (checkout.charge != null && (checkout.charge.amount == null || checkout.charge.amount_paid == null ||
      usdMinorUnits(checkout.charge.amount) !== 0 || usdMinorUnits(checkout.charge.amount_paid) !== 0 ||
      checkout.charge.currency !== "USD")) return blocked("checkout.charge");
  if ((checkout.customer?.customer_id ?? checkout.customer?.id) !== attempt.providerCustomerId) return blocked("checkout.customer.customer_id");
  return verifyBachsNativeSubscription({ checkout, attempt, verifyAgreement, savedEvidence });
}

async function verifyBachsNativeSubscription({ checkout, attempt, verifyAgreement, savedEvidence, receipt }) {
  const blocked = field => ({ status: "awaiting_evidence", field });
  let subscriptionId = checkout.subscription?.subscription_id ?? checkout.subscription?.id;
  if (!subscriptionId) {
    const matches = await findBachsSubscriptionsForCheckout(attempt.providerCustomerId, checkout.checkout_id);
    if (matches.length !== 1) return blocked("subscription.metadata.checkout_id");
    subscriptionId = matches[0].subscription_id ?? matches[0].id;
  }
  if (typeof subscriptionId !== "string" || !subscriptionId) return blocked("subscription.subscription_id");
  const subscription = await getBachsSubscription(subscriptionId);
  if ((subscription?.subscription_id ?? subscription?.id) !== subscriptionId) return blocked("subscription.subscription_id");
  if (subscription.customer?.customer_id !== attempt.providerCustomerId) return blocked("subscription.customer.customer_id");
  if (subscription.metadata?.checkout_id !== checkout.checkout_id) return blocked("subscription.metadata.checkout_id");
  if ((subscription.product_id ?? subscription.product?.product_id ?? subscription.product?.id) !== attempt.bachsTrialProductId)
    return blocked("subscription.product");
  if (subscription.status !== "trialing") return blocked("subscription.status");
  if (subscription.currency !== "USD") return blocked("subscription.currency");
  if (usdMinorUnits(subscription.amount) !== attempt.consent.renewalMinor) return blocked("subscription.amount");
  if (subscription.quantity !== 1) return blocked("subscription.quantity");
  if (subscription.billing_cycle?.interval !== "month" || subscription.billing_cycle.frequency !== 1) return blocked("subscription.billing_cycle");
  if (subscription.collection_method !== "charge_automatically") return blocked("subscription.collection_method");
  if (subscription.cancel_at_period_end !== false || subscription.canceled_at != null) return blocked("subscription.cancel_at_period_end");
  const start = Date.parse(checkout.completed_at);
  const end = Date.parse(subscription.trial_end);
  if (!Number.isFinite(start)) return blocked("checkout.completed_at");
  // Bachs timestamps the trial schedule and checkout completion separately.
  if (!Number.isFinite(end) || Math.abs(end - start - attempt.consent.introHours * 3_600_000) > 1000)
    return blocked("subscription.trial_end");
  if (Date.parse(subscription.next_billed_at) !== end) return blocked("subscription.next_billed_at");
  if (end <= Date.now()) return blocked("subscription.trial_end");
  const agreement = await verifyAgreement({ checkout, attempt, savedEvidence, methodId: subscription.payment_method_id });
  if (!agreement) return blocked("payment_method.saved linked to checkout customer");
  if (agreement.unavailable) return blocked("payment_method.saved ambiguous payment method");
  if (!agreement.paymentMethodId) return blocked("payment_method.saved.payment_method_id");
  return {
    provider: "bachs", status: "successful", id: checkout.checkout_id, tx_ref: checkout.reference,
    checkoutId: checkout.checkout_id, amount: 0, currency: "USD", payment_type: "card", ...receipt,
    agreement: { customerId: agreement.customerId, paymentMethodId: agreement.paymentMethodId },
    nativeTrial: { subscriptionId, start: new Date(start), end: new Date(end) },
  };
}


function matchesPaidCheckout(checkout, terms) {
  const recurring = checkout.recurring;
  return checkout.mode === "subscription" && checkout.currency === terms.currency &&
    usdMinorUnits(checkout.subtotal) === terms.initialMinor &&
    recurring?.currency === terms.currency && usdMinorUnits(recurring.amount) === terms.renewalMinor &&
    recurring.interval === "month" && recurring.interval_count === 1 &&
    recurring.trial_interval === "day" && recurring.trial_interval_count * 24 === terms.introHours;
}

async function startPaidIntro({ txRef, email, redirectUrl, terms, bachsTrialProductId, feeProductId }) {
  const cancel = new URL(redirectUrl);
  cancel.searchParams.set("cancelled", "1");
  const created = await createBachsCheckoutSession({
    customer: { email }, reference: txRef, payment_method_types: ["USD_CARD"], billing_currency: terms.currency,
    product_cart: [{ product_id: feeProductId, quantity: 1 }, { product_id: bachsTrialProductId, quantity: 1 }],
    ...(!(process.env.BACHS_API_KEY?.startsWith("sk_sandbox_") &&
      ["localhost", "127.0.0.1", "[::1]"].includes(cancel.hostname)) &&
      { success_url: redirectUrl, cancel_url: cancel.href }),
  }, { idempotencyKey: `${txRef}-checkout` });
  const providerCheckoutId = created.checkout_id;
  try {
    const hosted = new URL(created.checkout_url);
    const token = hosted.pathname.match(/^\/c\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    if (!token || !isIntroCheckoutUrl("bachs", hosted.href)) return { state: "unconfirmed", providerCheckoutId };
    const checkout = await retryBachsNetworkRequest(() => getBachsCheckoutSession(providerCheckoutId));
    if (checkout.checkout_id !== providerCheckoutId || checkout.reference !== txRef || checkout.status !== "open" ||
        !matchesPaidCheckout(checkout, terms)) return { state: "unconfirmed", providerCheckoutId };
    const { data } = await retryBachsNetworkRequest(() => axios.post(new URL(`/api/checkouts/${token}/quote`, hosted.origin).href, {
      currency: terms.currency, payment_method: "USD_CARD", product_id: feeProductId,
    }, { timeout: 12_000, maxRedirects: 0 }));
    const baseMinor = usdMinorUnits(data.amount_local_base);
    const processingFee = usdMinorUnits(data.processing_fee);
    const feeMinor = data.customer_bears_fee === false ? 0 : processingFee;
    const totalMinor = usdMinorUnits(data.total_amount);
    if (data.currency !== terms.currency || data.payment_method !== "USD_CARD" ||
        (terms.role === "talent" && feeMinor !== 0) || baseMinor !== terms.initialMinor || usdMinorUnits(data.base_amount_usd) !== baseMinor ||
        processingFee === null || feeMinor === null || totalMinor !== baseMinor + feeMinor) return { state: "unconfirmed", providerCheckoutId };
    return { state: "ready", checkoutUrl: hosted.href, providerCheckoutId,
      checkoutQuote: { currency: terms.currency, baseMinor, feeMinor, totalMinor } };
  } catch (error) {
    console.warn("Bachs Intro quote unavailable", { providerCheckoutId, code: error.code, status: error.response?.status });
    // Keep the provider ID and original reference if the hosted link may be collectible.
    return { state: "unconfirmed", providerCheckoutId };
  }
}

async function verifyPaidIntro({ checkout, attempt, verifyAgreement, savedEvidence, bindCustomer }) {
  const blocked = field => ({ status: "awaiting_evidence", field });
  const terms = attempt.consent;
  const quote = attempt.checkoutQuote;
  const customerId = checkout.customer?.customer_id ?? checkout.customer?.id;
  const email = attempt.bachsCheckoutEmail?.toLowerCase();
  if (!customerId || !email || checkout.customer?.email?.toLowerCase() !== email ||
      (attempt.providerCustomerId && attempt.providerCustomerId !== customerId)) return blocked("checkout.customer");
  if (!attempt.bachsIntroFeeProductId || !matchesPaidCheckout(checkout, terms) ||
      checkout.payment_status !== "succeeded") return blocked("checkout.amount or recurring terms");
  const paymentId = checkout.charge?.payment_id ?? checkout.charge?.charge_id ?? checkout.charge?.id;
  if (!paymentId) return blocked("checkout.charge.payment_id");
  const payment = await getBachsPayment(paymentId);
  const verified = asBachsPayment(payment, paymentId);
  if (verified?.status !== "successful" || verified.checkoutId !== checkout.checkout_id ||
      verified.tx_ref !== attempt._id || verified.currency !== terms.currency || payment.payment_method !== "USD_CARD")
    return blocked("payment.status or checkout reference");
  const paymentCustomer = payment.customer?.customer_id ?? payment.customer?.id ?? payment.customer_id;
  // If the payment only supplies email, checkout and subscription still bind a
  // provider customer ID, and signed saved-method evidence is required below.
  if (paymentCustomer ? paymentCustomer !== customerId : payment.customer?.email?.toLowerCase() !== email)
    return blocked("payment.customer");
  const lines = payment.line_items;
  const matchesLine = (productId, amount) => lines.filter(line => line.product_id === productId &&
    line.quantity === 1 && line.currency === terms.currency && usdMinorUnits(line.unit_amount) === amount &&
    usdMinorUnits(line.line_total) === amount).length === 1;
  if (!Array.isArray(lines) || lines.length !== 2 || !matchesLine(attempt.bachsIntroFeeProductId, terms.initialMinor) ||
      !matchesLine(attempt.bachsTrialProductId, terms.renewalMinor)) return blocked("payment.line_items");
  const fees = payment.fees;
  let providerFee = 0;
  if (fees != null) {
    if (fees.currency !== terms.currency || !Array.isArray(fees.breakdown)) return blocked("payment.fees");
    for (const part of fees.breakdown) {
      const amount = usdMinorUnits(part.amount);
      if (part.type !== "processing" || amount === null) return blocked("payment.fees.breakdown");
      providerFee += amount;
    }
    if (usdMinorUnits(fees.amount) !== providerFee || usdMinorUnits(payment.fee_usd) !== providerFee) return blocked("payment.fees.amount");
  } else if (usdMinorUnits(payment.fee_usd) !== 0) return blocked("payment.fees");
  if (providerFee && typeof payment.merchant_bears_cost !== "boolean") return blocked("payment.merchant_bears_cost");
  const buyerFee = payment.merchant_bears_cost ? 0 : providerFee;
  const paid = usdMinorUnits(payment.amount_paid);
  if (quote?.currency !== terms.currency || quote.baseMinor !== terms.initialMinor || quote.feeMinor !== buyerFee ||
      quote.totalMinor !== paid || paid !== terms.initialMinor + buyerFee ||
      ![terms.initialMinor, paid].includes(usdMinorUnits(checkout.amount)) ||
      usdMinorUnits(checkout.charge.amount_paid) !== paid) return blocked("payment total or processing fee");
  if (!attempt.providerCustomerId) {
    if (!await bindCustomer?.(customerId)) return blocked("checkout.customer binding");
    attempt = { ...attempt, providerCustomerId: customerId };
  }
  return verifyBachsNativeSubscription({ checkout, attempt, verifyAgreement, savedEvidence,
    receipt: { id: paymentId, amount: terms.initialMinor / 100, charged_amount: paid / 100, processingFeeMinor: buyerFee } });
}
