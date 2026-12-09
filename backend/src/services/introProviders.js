import flutterwave from "../utils/flutterwave.js";
import {
  createBachsCheckoutSession, createBachsCustomer, createBachsSavedCardCharge, getBachsCheckoutSession, getBachsPayment,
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
    return provider === "bachs" && url.origin === "https://checkout.bachs.io" &&
      !url.username && !url.password && url.pathname.startsWith("/c/");
  } catch { return false; }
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
    currency: payment.currency, amount: payment.amount, checkoutId: payment.checkout_id, payment_type: "card", declineCode: payment.substatus,
  };
}

export async function verifyBachsIntroPayment(id) {
  if (typeof id !== "string" || !id) return null;
  return asBachsPayment(await getBachsPayment(id), id);
}

// verifyAgreement must establish that the method was saved by this checkout,
// belongs to the returned customer and has a confirmed cross-account identity.
export function createBachsIntroMerchant({
  verifyAgreement, resolveChargeId, cardIdentityKey, automaticRenewalConfirmed,
  noChargeCardSetupConfirmed, crossAccountIdentityConfirmed, isRetryableDecline = () => false,
}) {
  return {
    provider: "bachs", cardIdentityKey, noChargeCardSetupConfirmed, crossAccountIdentityConfirmed,
    automaticRenewalConfirmed: automaticRenewalConfirmed === true && typeof verifyAgreement === "function",
    cardIdentity: result => result.cardIdentity,
    checkout: {
      async start({ txRef, email, redirectUrl, terms, bindCustomer }) {
        const customer = await createBachsCustomer({ email, metadata: { intro_ref: txRef } }, `${txRef}-customer`);
        if (!customer?.customer_id) return { state: "unconfirmed" };
        if (!await bindCustomer(customer.customer_id)) return { state: "rejected" };
        const cancelUrl = new URL(redirectUrl);
        cancelUrl.searchParams.set("cancelled", "1");
        const checkout = await createBachsCheckoutSession({
          customer: { customer_id: customer.customer_id },
          reference: txRef, save_payment_method: true, payment_method_types: ["USD_CARD"],
          ...(terms.initialMinor ? { pricing: { currency: "USD", amount: (terms.initialMinor / 100).toFixed(2) } } : {}),
          success_url: redirectUrl, cancel_url: cancelUrl.href,
        }, { idempotencyKey: `${txRef}-checkout` });
        return { state: "ready", checkoutUrl: checkout.checkout_url, providerCheckoutId: checkout.checkout_id };
      },
      async verify({ attempt, savedEvidence }) {
        const checkout = await getBachsCheckoutSession(attempt.providerCheckoutId);
        if (checkout?.checkout_id !== attempt.providerCheckoutId || checkout.reference !== attempt._id) return null;
        if (["cancelled", "expired"].includes(checkout.status) &&
            checkout.charge == null && checkout.subscription == null &&
            [null, "canceled"].includes(checkout.payment_status)) return { status: "closed" };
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
            !agreement.paymentMethodId || !agreement.cardIdentity) return null;
        return { ...receipt, agreement: { customerId: agreement.customerId, paymentMethodId: agreement.paymentMethodId },
          cardIdentity: agreement.cardIdentity };
      },
    },
    renewals: {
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
