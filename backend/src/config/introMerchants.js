import { getBachsEvent, getBachsSavedMethodEvents } from "../utils/bachs.js";
import { createBachsIntroMerchant, createFlutterwaveIntroMerchant } from "../services/introProviders.js";
import { SubscriptionProviderEvent } from "../models/SubscriptionLifecycle.js";

const enabled = (env, name) => env[name] === "true";

function fingerprintOf(payload, field) {
  const value = field === "card_fingerprint" ? payload?.card_fingerprint :
    field === "card.fingerprint" ? payload?.card?.fingerprint : null;
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,256}$/.test(value) && !/^\d+$/.test(value)
    ? value : null;
}

export function bachsSavedCardEvent(event) {
  const source = event.data;
  return { ...event, data: {
    customer: { customer_id: source.customer?.customer_id },
    ...(typeof source.checkout_id === "string" && source.checkout_id && { checkout_id: source.checkout_id }),
    payment_method_id: source.payment_method_id,
    type: source.type,
    currency: source.currency,
  } };
}

async function verifyBachsAgreement({ checkout, attempt, methodId }) {
  const customerId = checkout.customer?.customer_id ?? checkout.customer?.id;
  if (!customerId || customerId !== attempt.providerCustomerId) return null;
  // Native retries can share a customer. Require the verified subscription's
  // method when a saved-card event omits the checkout ID.
  if (attempt.bachsTrialProductId && (typeof methodId !== "string" || !methodId)) return null;
  const matches = await SubscriptionProviderEvent.find({
    provider: "bachs", eventType: "payment_method.saved", providerCreatedAt: { $gte: attempt.createdAt },
    "payload.data.customer.customer_id": customerId, "payload.data.type": "card", "payload.data.currency": "USD",
    ...(methodId && { "payload.data.payment_method_id": methodId }),
    "payload.data.checkout_id": { $in: [attempt.providerCheckoutId, null] },
  }).select("payload.data.payment_method_id").lean();
  const evidence = matches.map(row => row.payload.data).filter(row => typeof row.payment_method_id === "string" && row.payment_method_id.trim());
  if (!evidence.length && attempt.bachsIntroFeeProductId && methodId) {
    try {
      const events = await getBachsSavedMethodEvents();
      for (const event of events) {
        if (!(Date.parse(event.created_at) >= +new Date(attempt.createdAt))) continue;
        const payload = await getBachsEvent(event.event_id);
        const data = payload?.data;
        if (payload?.id === event.event_id && payload.type === "payment_method.saved" &&
            data?.customer?.customer_id === customerId && data.payment_method_id === methodId &&
            data.type === "card" && data.currency === "USD" &&
            (!data.checkout_id || data.checkout_id === attempt.providerCheckoutId)) {
          return { customerId, paymentMethodId: methodId };
        }
      }
    } catch {
      // Refresh can retry when Bachs evidence is available.
    }
  }
  if (!evidence.length) return null;
  const { payment_method_id: paymentMethodId } = evidence[0];
  if (evidence.some(row => row.payment_method_id !== paymentMethodId)) {
    return { unavailable: true };
  }
  return { customerId, paymentMethodId };
}

export function configuredIntroMerchants(env = process.env) {
  const options = prefix => {
    const codes = new Set((env[prefix + "_INTRO_RETRYABLE_DECLINE_CODES"] || "").split(",").map(code => code.trim()).filter(Boolean));
    return {
      automaticRenewalConfirmed: enabled(env, prefix + "_INTRO_RENEWALS_CONFIRMED"),
      noChargeCardSetupConfirmed: enabled(env, prefix + "_INTRO_TALENT_SETUP_CONFIRMED"),
      isRetryableDecline: transaction => codes.has(transaction.declineCode ?? transaction.processor_response),
      checkoutEnabled: role => enabled(env, prefix + "_INTRO_" + role.toUpperCase() + "_ENABLED"),
    };
  };
  const merchants = {};
  if (env.BACHS_API_KEY && env.BACHS_WEBHOOK_SECRET) {
    const settings = options("BACHS");
    const feeProductId = env.BACHS_INTRO_EMPLOYER_FEE_PRODUCT_ID?.trim();
    const nativeEmployerProducts = Object.fromEntries(["bronze", "silver", "platinum"]
      .map(plan => [plan, env[`BACHS_INTRO_EMPLOYER_${plan.toUpperCase()}_PRODUCT_ID`]?.trim()])
      .filter(([, id]) => id && id !== feeProductId));
    const employerReady = Boolean(feeProductId) && Object.keys(nativeEmployerProducts).length === 3 &&
      new Set(Object.values(nativeEmployerProducts)).size === 3;
    const nativeTalentProductId = env.BACHS_INTRO_TALENT_PUBLIC_PRODUCT_ID?.trim();
    const talentFeeProductId = env.BACHS_INTRO_TALENT_FEE_PRODUCT_ID?.trim();
    const talentReady = Boolean(nativeTalentProductId && talentFeeProductId &&
      nativeTalentProductId !== talentFeeProductId &&
      ![nativeTalentProductId, talentFeeProductId].some(id =>
        [env.BACHS_TALENT_PUBLIC_PRODUCT_ID?.trim(), feeProductId, ...Object.values(nativeEmployerProducts)].includes(id)));
    merchants.bachs = {
      ...createBachsIntroMerchant({
        ...settings, verifyAgreement: verifyBachsAgreement,
        ...(employerReady && { nativeEmployerProducts, employerFeeProductId: feeProductId }),
        nativeTalentProductId, talentFeeProductId,
      }),
      checkoutEnabled: role => settings.checkoutEnabled(role) && (role === "talent" ? talentReady : employerReady),
    };
  }
  const secret = env.INTRO_CARD_IDENTITY_KEY;
  if (env.FLW_SECRET_KEY && env.FLW_SECRET_HASH && /^[a-fA-F0-9]{64}$/.test(secret || "")) {
    const settings = options("FLUTTERWAVE");
    merchants.flutterwave = {
      ...createFlutterwaveIntroMerchant({
        ...settings, merchantCountry: env.FLUTTERWAVE_INTRO_MERCHANT_COUNTRY,
        cardIdentityKey: Buffer.from(secret, "hex"),
        crossAccountIdentityConfirmed: enabled(env, "FLUTTERWAVE_INTRO_CARD_IDENTITY_CONFIRMED") &&
          ["card_fingerprint", "card.fingerprint"].includes(env.FLUTTERWAVE_INTRO_FINGERPRINT_FIELD),
        cardIdentity: receipt => fingerprintOf(receipt, env.FLUTTERWAVE_INTRO_FINGERPRINT_FIELD),
      }),
      checkoutEnabled: settings.checkoutEnabled,
    };
  }
  return merchants;
}
