import flutterwave from "../utils/flutterwave.js";

const rejectionReasons = new Map([
  ["Authorization required", "authorization_required"],
  ["merchant secret key required", "merchant_key_required"],
]);

export function matchesFlutterwaveRejection(proof, txRef, attemptId) {
  return Boolean(proof && typeof txRef === "string" && txRef && typeof attemptId === "string" && attemptId &&
    proof.provider === "flutterwave" && proof.httpStatus === 401 && proof.txRef === txRef &&
    proof.attemptId === attemptId && [...rejectionReasons.values()].includes(proof.reason));
}

const request = { timeout: 12_000, maxRedirects: 0 };

export function isFlutterwaveHostedCheckoutUrl(value) {
  if (typeof value !== "string" || value.length > 2048 || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    const isTestKey = process.env.FLW_SECRET_KEY?.trim().startsWith("FLWSECK_TEST-");
    const allowedOrigin = url.origin === "https://checkout.flutterwave.com" ||
      (isTestKey && url.origin === "https://checkout-v2.dev-flutterwave.com");
    return allowedOrigin && !url.username && !url.password &&
      /^\/v3\/hosted\/pay\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export async function readDiscountRecurringPlan(planId) {
  const response = await flutterwave.get(`/payment-plans/${planId}`, request);
  return response.data?.status === "success" ? response.data.data : null;
}

export async function requestFlutterwaveHostedCheckout(payload) {
  try {
    const response = await flutterwave.post("/payments", payload, request);
    if (response.data?.status !== "success") return { state: "unconfirmed" };
    const data = response.data.data;
    return { state: "ready", checkoutUrl: data?.link, providerExpiresAt: data?.expires_at ?? data?.link_expiration };
  } catch (error) {
    const { status, data, headers } = error.response ?? {};
    const json = /^application\/json(?:;|$)/i.test(headers?.["content-type"] ?? "");
    const reason = rejectionReasons.get(data?.message);
    // Only explicit pre-dispatch denials from this provider request qualify.
    // An HTTP status, gateway challenge, or an unknown error may hide a live link.
    if (status !== 401 || !json || headers?.["cf-mitigated"] === "challenge" ||
        data?.status !== "error" || data.data !== null || !reason ||
        (data.tx_ref != null && data.tx_ref !== payload.tx_ref)) return { state: "unconfirmed" };
    return { state: "rejected", rejection: {
      provider: "flutterwave", httpStatus: status, txRef: payload.tx_ref,
      attemptId: payload.meta?.checkoutAttemptId, reason,
    } };
  }
}
