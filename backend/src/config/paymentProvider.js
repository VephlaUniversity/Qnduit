
import process from "node:process";

const supportedProviders = new Set(["flutterwave", "bachs"]);

export const getActiveSubscriptionPaymentProvider = () => {
  const provider = (
    process.env.SUBSCRIPTION_PAYMENT_PROVIDER || "flutterwave"
  ).trim().toLowerCase();

  if (!supportedProviders.has(provider)) {
    const error = new Error(
      "SUBSCRIPTION_PAYMENT_PROVIDER must be either 'flutterwave' or 'bachs'."
    );

    error.code = "SUBSCRIPTION_PAYMENT_PROVIDER_INVALID";
    error.status = 500;

    throw error;
  }

  return provider;
};
