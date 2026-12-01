
import process from "node:process";
import { Bachs } from "@bachs/sdk";

let client;

const supportedProviders = new Set(["flutterwave", "bachs"]);

/**
 * Determines which provider should initialize NEW subscription checkouts.
 *
 * Flutterwave remains the default to protect existing behaviour.
 * Existing payments must always be verified using their recorded provider,
 * not this setting.
 */
export function getSubscriptionPaymentProvider() {
  const provider = (
    process.env.SUBSCRIPTION_PAYMENT_PROVIDER || "flutterwave"
  ).trim().toLowerCase();

  if (!supportedProviders.has(provider)) {
    const error = new Error(
      "SUBSCRIPTION_PAYMENT_PROVIDER must be flutterwave or bachs."
    );

    error.code = "SUBSCRIPTION_PROVIDER_CONFIGURATION";
    error.status = 503;

    throw error;
  }

  return provider;
}

/**
 * Returns the shared Bachs SDK client.
 *
 * The environment is selected automatically from the API key:
 * sk_sandbox_... -> sandbox
 * sk_live_...    -> production
 */
export function getBachsClient() {
  const apiKey = process.env.BACHS_API_KEY?.trim();

  if (!apiKey) {
    const error = new Error("Bachs API key is not configured.");

    error.code = "BACHS_CONFIGURATION_MISSING";
    error.status = 503;

    throw error;
  }

  if (
    !apiKey.startsWith("sk_sandbox_") &&
    !apiKey.startsWith("sk_live_")
  ) {
    const error = new Error(
      "Bachs API key must use a recognized sandbox or live key prefix."
    );

    error.code = "BACHS_CONFIGURATION_INVALID";
    error.status = 503;

    throw error;
  }

  if (!client) {
    client = new Bachs({
      apiKey,
      logLevel: "warn",
    });
  }

  return client;
}
