import { Buffer } from "node:buffer";

import axios from "axios";
import process from "node:process";
import { webhooks } from "@bachs/sdk";

export function bachsCheckoutReturnUrls(success, cancel) {
  const sandbox = process.env.BACHS_API_KEY?.trim().startsWith("sk_sandbox_");
  if (sandbox && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(success).hostname)) return {};
  return { success_url: success, cancel_url: cancel };
}

let client;
let configuredApiKey;

const getBachsClient = () => {
  const apiKey = process.env.BACHS_API_KEY?.trim();

  if (!apiKey) {
    const error = new Error("BACHS_API_KEY is not configured.");
    error.code = "BACHS_CONFIGURATION_ERROR";
    error.status = 503;
    throw error;
  }

  let baseURL;

  if (apiKey.startsWith("sk_sandbox_")) {
    baseURL = "https://sandbox-api.bachs.io/v1";
  } else if (apiKey.startsWith("sk_live_")) {
    baseURL = "https://api.bachs.io/v1";
  } else {
    const error = new Error("Invalid Bachs API key format.");
    error.code = "BACHS_CONFIGURATION_ERROR";
    error.status = 503;
    throw error;
  }

  if (!client || configuredApiKey !== apiKey) {
    client = axios.create({
      baseURL,
      timeout: 20000,
      maxRedirects: 0,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "Qnduit-Backend/1.0 (+https://qnduit.com)",
      },
    });

    configuredApiKey = apiKey;
  }

  return client;
};

const validateId = (value, label) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${label} is required.`);
  }

  return encodeURIComponent(value.trim());
};

export async function retryBachsNetworkRequest(request) {
  try {
    return await request();
  } catch (error) {
    if (!["ECONNABORTED", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(error.code)) throw error;
    return request();
  }
}

export async function getBachsSavedMethodEvents() {
  const client = getBachsClient();
  const { data } = await client.get("/webhooks/events", { params: { limit: 100 } });
  return (data?.items ?? []).filter(event => event.event_type === "payment_method.saved");
}

export async function getBachsEvent(eventId) {
  const { data } = await getBachsClient().get("/webhooks/events/" + validateId(eventId, "Bachs event ID"));
  return data?.payload;
}

// Create a hosted checkout session.
export const createBachsCheckoutSession = async (
  payload,
  { idempotencyKey } = {}
) => {
  if (!idempotencyKey || typeof idempotencyKey !== "string") {
    throw new TypeError("A persistent Bachs idempotency key is required.");
  }

  const response = await retryBachsNetworkRequest(() => getBachsClient().post(
    "/checkout-sessions",
    payload,
    {
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
    }
  ));

  const checkout = response.data;

  if (!checkout?.checkout_id || !checkout?.checkout_url) {
    const error = new Error(
      "Bachs returned an incomplete checkout response."
    );
    error.code = "BACHS_INVALID_CHECKOUT_RESPONSE";
    throw error;
  }

  return checkout;
};

export async function createBachsCustomer(payload, idempotencyKey) {
  const response = await getBachsClient().post("/customers", payload, {
    headers: { "Idempotency-Key": idempotencyKey },
  });
  return response.data;
}

export async function getBachsProduct(productId) {
  const { data } = await getBachsClient().get("/products/" + validateId(productId, "Bachs product ID"));
  return data;
}

export async function getBachsFeePreference() {
  const { data } = await getBachsClient().get("/accounts/checkout/settings");
  return data?.fee_preference;
}

export async function createBachsSavedCardCharge(payload, idempotencyKey) {
  const response = await getBachsClient().post("/charges", payload, {
    headers: { "Idempotency-Key": idempotencyKey },
  });
  return response.data;
}

// Retrieve a checkout session.
export const getBachsCheckoutSession = async checkoutId => {
  const id = validateId(checkoutId, "Bachs checkout ID");

  const response = await getBachsClient().get(
    `/checkout-sessions/${id}`
  );

  return response.data;
};

// Retrieve a payment.
export const getBachsPayment = async paymentId => {
  const id = validateId(paymentId, "Bachs payment ID");

  const response = await getBachsClient().get(
    `/payments/${id}`
  );

  return response.data;
};

// Verify Bachs webhook signature using the original request body.
export const verifyBachsWebhook = ({ rawBody, headers }) => {
  const secret = process.env.BACHS_WEBHOOK_SECRET?.trim();

  if (!secret) {
    const error = new Error(
      "BACHS_WEBHOOK_SECRET is not configured."
    );
    error.code = "BACHS_CONFIGURATION_ERROR";
    error.status = 503;
    throw error;
  }

  if (!Buffer.isBuffer(rawBody)) {
    const error = new Error(
      "Original webhook request body is unavailable."
    );
    error.code = "BACHS_RAW_BODY_MISSING";
    error.status = 400;
    throw error;
  }

  return webhooks.constructEvent(rawBody, headers, secret);
};


// Retrieve an existing subscription.
export const getBachsSubscription = async subscriptionId => {
  const id = validateId(subscriptionId, "Bachs subscription ID");

  const response = await getBachsClient().get(
    `/subscriptions/${id}`
  );

  return response.data;
};

// A trial checkout response can omit the embedded subscription. Bachs
// links native subscriptions to the checkout through provider metadata.
export async function findBachsSubscriptionsForCheckout(customerId, checkoutId) {
  const { data } = await getBachsClient().get("/subscriptions", {
    params: { customer_id: customerId },
  });
  return (Array.isArray(data?.items) ? data.items : []).filter(
    subscription => subscription?.metadata?.checkout_id === checkoutId
  );
}

export const updateBachsSubscriptionPlan = async (
  subscriptionId,
  productId,
  { idempotencyKey } = {}
) => {
  const id = validateId(subscriptionId, "Bachs subscription ID");

  if (
    typeof productId !== "string" ||
    !productId.trim() ||
    productId.trim().length > 64
  ) {
    throw new TypeError("A valid Bachs product ID is required.");
  }

  if (
    typeof idempotencyKey !== "string" ||
    !idempotencyKey.trim()
  ) {
    throw new TypeError(
      "A persistent Bachs idempotency key is required."
    );
  }

  const response = await getBachsClient().patch(
    `/subscriptions/${id}`,
    {
      product_id: productId.trim(),
      proration_behavior: "invoice_now",
    },
    {
      headers: {
        "Idempotency-Key": idempotencyKey.trim(),
      },
    }
  );

  const subscription = response.data;

  if (
    !subscription ||
    subscription.id !== subscriptionId.trim()
  ) {
    const error = new Error(
      "Bachs returned an invalid subscription update response."
    );
    error.code = "BACHS_INVALID_SUBSCRIPTION_RESPONSE";
    throw error;
  }

  return subscription;
};


export async function cancelBachsTrialSubscription(subscriptionId) {
  const id = validateId(subscriptionId, "Bachs subscription ID");
  const current = await getBachsSubscription(subscriptionId);
  if (current?.cancel_at_period_end === true || current?.status === "canceled") return current;
  const { data } = await getBachsClient().delete(`/subscriptions/${id}`, {
    data: { cancel_at_period_end: true, reason: "Customer requested" },
    headers: { "Idempotency-Key": `qnduit-trial-cancel-${id}` },
  });
  return data;
}
