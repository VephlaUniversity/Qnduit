
import { BachsWebhookError } from "@bachs/sdk";

import {
  verifyBachsWebhook,
} from "../utils/bachs.js";

import { bachsSavedCardEvent } from "../config/introMerchants.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { introMerchantFor, verifyBachsIntroPayment } from "../services/introProviders.js";
import { closeBachsIntroCheckout, reconcileBachsIntroCheckout } from "../services/introOffer.js";
import { readBachsPendingPayment } from "../services/pendingPaymentGateway.js";
import { closePendingPayment, recordFailedCollection } from "../services/pendingPayment.js";
import { settleVerifiedIntroRenewal } from "../services/introRenewal.js";
import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";

import {
  activateVerifiedSubscription,
  recordUnlinkedSubscriptionCharge,
  syncBachsSubscription,
  syncBachsInvoice,
  syncBachsUpgradeInvoiceCreated,
} from "../services/subscriptionLifecycle.js";

import {
  SubscriptionProviderEvent,
} from "../models/SubscriptionLifecycle.js";

const eventRecordId = eventId => `bachs:${eventId}`;

const eventDate = value => {
  if (!value) return undefined;

  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
};

const respond = (res, status, message) =>
  res.status(status).send(message);

async function persistEvent(event) {
  const id = eventRecordId(event.id);

  try {
    await SubscriptionProviderEvent.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          provider: "bachs",
          eventId: event.id,
          eventType: event.type,
          providerCreatedAt: eventDate(event.created_at),
          payload: event,
          status: "received",
          attempts: 0,
        },
      },
      { upsert: true }
    );
  } catch (error) {
    // Concurrent delivery can race on the unique event ID.
    if (error.code !== 11000) throw error;
  }

  return id;
}

async function claimEvent(id) {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 2 * 60 * 1000);

  return SubscriptionProviderEvent.findOneAndUpdate(
    {
      _id: id,
      $or: [
        { status: "received" },
        { status: "failed" },
        {
          status: "processing",
          processingStartedAt: { $lt: staleBefore },
        },
      ],
    },
    {
      $set: {
        status: "processing",
        processingStartedAt: now,
      },
      $unset: {
        lastError: 1,
        processedAt: 1,
      },
      $inc: {
        attempts: 1,
      },
    },
    {
      new: true,
    }
  );
}

async function finishEvent(id, { status, reason } = {}) {
  await SubscriptionProviderEvent.updateOne(
    {
      _id: id,
      status: "processing",
    },
    {
      $set: {
        status,
        processedAt: new Date(),
        ...(reason ? { lastError: String(reason).slice(0, 1000) } : {}),
      },
      $unset: {
        processingStartedAt: 1,
      },
    }
  );
}

function normalizeBachsCollection(data) {
  return {
    provider: "bachs",
    id: data.charge_id,
    checkoutId: data.checkout_id,
    tx_ref: data.reference,
    status: data.status === "SUCCEEDED"
      ? "successful"
      : data.status,
    amount: Number(data.amount),
    currency: data.currency,
    productCart: data.product_cart,
    providerCustomerId:
      data.customer?.id || data.customer?.customer_id || null,
  };
}

async function findPaymentByReference(txRef) {
  const [talentPayment, employerPayment] = await Promise.all([
    TalentPayment.findOne({
      provider: "bachs",
      txRef,
    }).lean(),

    EmployerPayment.findOne({
      provider: "bachs",
      txRef,
    }).lean(),
  ]);

  const matches = [];

  if (talentPayment) {
    matches.push({
      role: "talent",
      payment: talentPayment,
    });
  }

  if (employerPayment) {
    matches.push({
      role: "employer",
      payment: employerPayment,
    });
  }

  return matches;
}

async function recordFailedCheckout(data) {
  if (data.status !== "FAILED" || typeof data.reference !== "string" || !data.reference ||
      typeof data.checkout_id !== "string" || !data.checkout_id ||
      typeof data.charge_id !== "string" || !data.charge_id) return null;
  const matches = await findPaymentByReference(data.reference);
  if (matches.length !== 1) return null;
  const { role, payment } = matches[0];
  if (payment.providerCheckoutId !== data.checkout_id || payment.metadata?.introRenewalRef ||
      payment.metadata?.upgradeRequest || !["subscription", "subscription_intro"].includes(payment.type)) return null;
  if (payment.metadata?.discountCheckoutAttemptId) return null;
  await recordFailedCollection(role, payment, data.charge_id);
  return { status: "processed" };
}

async function processCheckoutExpired(data) {
  if (data.status !== "expired" || !["subscription", "payment", "setup"].includes(data.mode) ||
      data.payment_status !== null || data.charge !== null || data.subscription !== null ||
      typeof data.checkout_id !== "string" || !data.checkout_id ||
      typeof data.reference !== "string" || !data.reference) {
    return { status: "ignored", reason: "Incomplete Bachs checkout expiry evidence." };
  }
  const matches = await findPaymentByReference(data.reference);
  if (matches.length !== 1 || matches[0].payment.providerCheckoutId !== data.checkout_id) {
    return { status: "ignored", reason: "Bachs expiry did not match the saved checkout." };
  }
  const { role, payment } = matches[0];
  if (data.mode === "setup" && (role !== "talent" || payment.type !== "subscription_intro")) {
    return { status: "ignored", reason: "Bachs setup expiry did not match a Talent Intro." };
  }
  if (payment.type === "subscription_intro") {
    const closed = await closeBachsIntroCheckout({ txRef: payment.txRef, checkoutId: data.checkout_id, outcome: "expired" });
    return { status: closed ? "processed" : "ignored" };
  }
  const closed = await closePendingPayment({ role, accountId: payment[role], payment, outcome: "expired" });
  return { status: closed ? "processed" : "ignored" };
}

async function processIntroCheckout({ txRef, checkoutId, merchant, savedEvidence }) {
  if (typeof txRef !== "string" || !txRef.startsWith("QND-INTRO-") || txRef.startsWith("QND-INTRO-RENEWAL-")) return null;
  const result = await reconcileBachsIntroCheckout({ txRef, checkoutId, merchant, savedEvidence });
  if (result?.state === "pending") throw new Error("Bachs Intro checkout is awaiting verified evidence.");
  return { status: result?.state === "redeemed" ? "processed" : "ignored", reason: result?.state };
}

async function processIntroRenewal(data, merchant) {
  if (data.checkout_id || !data.charge_id || (!data.reference && !introMerchantFor(merchant, "bachs")) ||
      (data.reference && (typeof data.reference !== "string" || !data.reference.startsWith("QND-INTRO-RENEWAL-")))) return null;
  const transaction = await verifyBachsIntroPayment(data.charge_id);
  if (!transaction) throw new Error("Bachs charge is awaiting verified evidence.");
  if (!transaction.tx_ref.startsWith("QND-INTRO-RENEWAL-")) return null;
  const matches = await findPaymentByReference(transaction.tx_ref);
  if (matches.length !== 1 || !matches[0].payment.metadata?.introRenewalRef) {
    return { status: "ignored", reason: "Bachs Intro renewal reference is not linked." };
  }
  const { role, payment } = matches[0];
  await settleVerifiedIntroRenewal({
    role, paymentId: payment._id, offerRef: payment.metadata.introRenewalRef,
    transaction, gateway: introMerchantFor(merchant, "bachs")?.renewals,
  });
  return { status: "processed" };
}

async function processCollectionSucceeded(data) {
  const transaction = normalizeBachsCollection(data);

  if (
    data.status !== "SUCCEEDED" ||
    typeof data.reference !== "string" ||
    !data.reference ||
    typeof data.checkout_id !== "string" ||
    !data.checkout_id ||
    typeof data.charge_id !== "string" ||
    !data.charge_id ||
    !Array.isArray(data.product_cart) ||
    !Number.isFinite(transaction.amount) ||
    transaction.amount <= 0 ||
    !/^[A-Z]{3}$/.test(transaction.currency || "")
  ) {
    return {
      status: "ignored",
      reason: "Incomplete or unsuccessful Bachs collection evidence.",
    };
  }

  const matches = await findPaymentByReference(data.reference);

  // Never guess ownership when a reference is missing, unmatched or ambiguous.
  if (matches.length !== 1) {
    await recordUnlinkedSubscriptionCharge(transaction);

    return {
      status: "ignored",
      reason: "Unmatched or ambiguous QNDUIT payment reference; charge requires reconciliation.",
    };
  }

  const { role, payment } = matches[0];

  // Do not allow an event from a different checkout to activate this payment.
  if (
    !payment.providerCheckoutId ||
    payment.providerCheckoutId !== data.checkout_id
  ) {
    await recordUnlinkedSubscriptionCharge(transaction);

    return {
      status: "ignored",
      reason: "Bachs checkout ID did not match the saved QNDUIT checkout.",
    };
  }

  let verified = transaction;
  if (role === "employer" && payment.type === "subscription") {
    const evidence = await readBachsPendingPayment(payment).catch(() => null);
    verified = evidence?.status === "successful" && evidence.transaction.id === transaction.id
      ? evidence.transaction
      : { ...transaction, providerCustomerId: undefined };
  }
  const result = await activateVerifiedSubscription({
    role,
    paymentId: payment._id,
    transaction: verified,
  });

  return {
    status: "processed",
    reason: result.activated
      ? "Subscription activated."
      : `Payment recorded without activation: ${result.reason || "activation blocked"}.`,
  };
}

export const handleBachsWebhook = async (req, res) => {
  let event;

  // Verify the original request bytes before trusting the event.
  try {
    event = verifyBachsWebhook({
      rawBody: req.rawBody,
      headers: req.headers,
    });
  } catch (error) {
    if (
      error instanceof BachsWebhookError ||
      error.code === "BACHS_RAW_BODY_MISSING"
    ) {
      return respond(res, 400, "Invalid Bachs webhook.");
    }

    if (error.code === "BACHS_CONFIGURATION_ERROR") {
      console.error("Bachs webhook configuration error:", error.message);
      return respond(res, 503, "Webhook configuration unavailable.");
    }

    console.error("Bachs webhook verification error:", error.message);
    return respond(res, 500, "Webhook verification failed.");
  }

  if (
    !event ||
    typeof event.id !== "string" ||
    !event.id ||
    typeof event.type !== "string" ||
    !event.data ||
    typeof event.data !== "object"
  ) {
    return respond(res, 400, "Invalid Bachs event envelope.");
  }

  let id;

  try {
    id = await persistEvent(event.type === "payment_method.saved" ? bachsSavedCardEvent(event) : event);

    const claimed = await claimEvent(id);

    if (!claimed) {
      const existing = await SubscriptionProviderEvent.findById(id)
        .select("status")
        .lean();

      if (
        existing?.status === "processed" ||
        existing?.status === "ignored"
      ) {
        return respond(res, 200, "Event already handled.");
      }

      // Allow Bachs to retry if another delivery is still processing
      // or an earlier attempt has not completed.
      return respond(res, 503, "Event processing is pending.");
    }

    let result;

    
    switch (event.type) {
      case "checkout.expired": {
        result = await processCheckoutExpired(event.data);
        break;
      }

      case "payment_method.saved": {
        const customerId = event.data.customer?.customer_id;
        const attempts = typeof customerId === "string" && customerId ? await IntroOfferAttempt.find({
          provider: "bachs", status: { $in: ["ready", "unconfirmed"] },
          $or: [{ providerCustomerId: customerId }, { sharedCustomerId: customerId }],
          providerCheckoutId: typeof event.data.checkout_id === "string" && event.data.checkout_id
            ? event.data.checkout_id : { $type: "string" },
        }).select("_id").lean() : [];
        const settled = await Promise.all(attempts.map(attempt => reconcileBachsIntroCheckout({
          txRef: attempt._id, merchant: req.app.locals.introOfferMerchant,
        })));
        result = { status: settled.some(item => ["redeemed", "reconciliation"].includes(item?.state)) ? "processed" : "ignored" };
        break;
      }
      case "checkout.completed":
      case "collection.succeeded":
      case "collection.failed": {
        const merchant = req.app.locals.introOfferMerchant;
        const data = event.data;
        result = (event.type === "collection.failed" ? await recordFailedCheckout(data) : null)
          ?? await processIntroCheckout({ txRef: data.reference, checkoutId: data.checkout_id, merchant, savedEvidence: event })
          ?? (event.type === "checkout.completed" ? null : await processIntroRenewal(data, merchant))
          ?? (event.type === "collection.succeeded" ? await processCollectionSucceeded(data) : { status: "ignored" });
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        if (
          event.type === "customer.subscription.deleted" &&
          event.data.status !== "canceled"
        ) {
          result = {
            status: "ignored",
            reason:
              "Bachs deletion event did not contain a canceled subscription status.",
          };
          break;
        }

        const syncResult = await syncBachsSubscription({
          data: event.data,
          eventId: event.id,
          eventCreatedAt: event.created_at,
          eventType: event.type,
        });

        if (syncResult?.retryable) {
          throw Object.assign(
            new Error(
              syncResult.reason ||
              "Bachs subscription reconciliation needs another attempt."
            ),
            { code: "BACHS_SUBSCRIPTION_RETRYABLE" }
          );
        }

        result = {
          status: syncResult?.synced ? "processed" : "ignored",
          reason:
            syncResult?.reason ||
            "Bachs subscription event synchronized.",
        };

        break;
      }

      case "invoice.created": {
        const invoiceResult = await syncBachsUpgradeInvoiceCreated({
          data: event.data,
          eventId: event.id,
          eventCreatedAt: event.created_at,
        });

        if (invoiceResult?.retryable) {
          throw Object.assign(
            new Error(
              invoiceResult.reason ||
              "Bachs upgrade invoice reconciliation needs another attempt."
            ),
            { code: "BACHS_UPGRADE_INVOICE_RETRYABLE" }
          );
        }

        result = {
          status: invoiceResult?.synced ? "processed" : "ignored",
          reason:
            invoiceResult?.reason ||
            "No pending Bachs upgrade matched this invoice.",
        };

        break;
      }

      case "invoice.paid":
      case "invoice.payment_failed": {
        const invoiceResult = await syncBachsInvoice({
          data: event.data,
          eventId: event.id,
          eventCreatedAt: event.created_at,
          eventType: event.type,
        });

        if (invoiceResult?.retryable) {
          throw Object.assign(
            new Error(
              invoiceResult.reason ||
              "Bachs invoice reconciliation needs another attempt."
            ),
            { code: "BACHS_INVOICE_RETRYABLE" }
          );
        }

        result = {
          status: invoiceResult?.synced ? "processed" : "ignored",
          reason:
            invoiceResult?.reason ||
            "Bachs invoice event reconciled.",
        };

        break;
      }

      default: {
        result = {
          status: "ignored",
          reason: `Event type ${event.type} is not handled by this webhook version.`,
        };
      }
    }

    await finishEvent(id, result);

    return respond(res, 200, "Webhook received.");
  } catch (error) {
    console.error("Bachs webhook processing error:", {
      eventId: event.id,
      eventType: event.type,
      message: error.message,
    });

    if (id) {
      try {
        await SubscriptionProviderEvent.updateOne(
          {
            _id: id,
            status: "processing",
          },
          {
            $set: {
              status: "failed",
              lastError: String(error.message || "Processing failed").slice(0, 1000),
            },
            $unset: {
              processingStartedAt: 1,
            },
          }
        );
      } catch (saveError) {
        console.error(
          "Could not update Bachs webhook event status:",
          saveError.message
        );
      }
    }

    return respond(res, 500, "Webhook processing failed.");
  }
};
