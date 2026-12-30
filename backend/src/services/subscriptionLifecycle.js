import { readBachsPendingPayment } from "./pendingPaymentGateway.js";
import { consumeCheckoutSwitch, recoveryWindow } from "./checkoutSwitch.js";
import { reconcileDuplicateBilling, reconcileHostedUpgradeBilling, reconcileStandardBachsCancellation } from "./duplicateBilling.js";
import { requireNewSubscriptionWithoutBilling } from "./noChargeEligibility.js";
import mongoose from "mongoose";
import process from "node:process";
import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import { confirmationId, recordSubscriptionConfirmation, dispatchSubscriptionConfirmation } from "./subscriptionConfirmation.js";
import { loadSubscriptionEvidence, subscriptionStatusFromEvidence } from "./subscriptionStatus.js";
import Talent from "../models/Talent.js";
import Employer from "../models/Employer.js";
import TalentSubscription from "../models/TalentSubscription.js";
import EmployerSubscription from "../models/EmployerSubscription.js";
import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";
import { SubscriptionLifecycle as Lifecycle, SubscriptionCancellation as Cancellation, SubscriptionCharge as Charge, SubscriptionDowngrade as Downgrade } from "../models/SubscriptionLifecycle.js";
import { planRequestHash, employerPlanAction } from "../utils/employerPlanRequest.js";
import { generateTalentUsername } from "../utils/generateTalentUsername.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { DiscountCheckoutAttempt } from "../models/DiscountCheckoutAttempt.js";
import { calculateDiscount } from "../utils/calculateDiscount.js";
import { discountedChargeOutcome, redeemHeldDiscount, redeemVerifiedDiscount } from "./discountRedemption.js";
import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { getBachsSubscription } from "../utils/bachs.js";

const adapters = {
  talent: { Account: Talent, Subscription: TalentSubscription, Payment: TalentPayment, plans: ["public"] },
  employer: { Account: Employer, Subscription: EmployerSubscription, Payment: EmployerPayment, plans: ["bronze", "silver", "platinum"] },
};
const failure = (status, code, message) => Object.assign(new Error(message), { status, code });
const adapterForRole = role => {
  if (!Object.hasOwn(adapters, role)) throw failure(400, "INVALID_SUBSCRIPTION_TARGET", "A valid account role is required.");
  return adapters[role];
};
const target = (role, accountId) => {
  if (!Object.hasOwn(adapters, role) || !/^[a-f\d]{24}$/i.test(String(accountId))) throw failure(400, "INVALID_SUBSCRIPTION_TARGET", "A valid account role and ID are required.");
  return adapters[role];
};
const generation = state => state?.generation || 0;
const key = (role, accountId) => `${role}:${String(accountId).toLowerCase()}`;
const linked = (subscription, payment) => Boolean(subscription && (subscription.lastTxRef || subscription.lastTransactionId)
  && subscription.plan === payment.plan && subscription.provider === payment.provider
  && (!subscription.lastTxRef || subscription.lastTxRef === payment.txRef)
  && (!subscription.lastTransactionId || subscription.lastTransactionId === payment.transactionId));
const fingerprint = (subscription, state) => createHash("sha256").update(JSON.stringify({
  id: String(subscription._id), generation: generation(state), status: subscription.status, plan: subscription.plan,
  provider: subscription.provider, start: subscription.currentPeriodStart, end: subscription.currentPeriodEnd,
  accessPlan: subscription.accessPlan, accessPlanHistory: subscription.accessPlanHistory, accessPlanGeneration: subscription.accessPlanGeneration,
  lastTxRef: subscription.lastTxRef, lastTransactionId: subscription.lastTransactionId, updatedAt: subscription.updatedAt,
})).digest("hex");

async function serialized(role, accountId, work, { allowMissingAccount = false } = {}) {
  const adapter = target(role, accountId), id = key(role, accountId);
  // Creating an empty guard does not change paid access. _id is always unique.
  try { await Lifecycle.updateOne({ _id: id }, { $setOnInsert: { generation: 0, version: 0 } }, { upsert: true }); }
  catch (error) { if (error.code !== 11000) throw error; }
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const state = await Lifecycle.findByIdAndUpdate(id, { $inc: { version: 1 } }, { new: true, session }).lean();
      const account = await adapter.Account.findById(accountId).session(session);
      if (!account && !allowMissingAccount) throw failure(404, "SUBSCRIPTION_ACCOUNT_MISSING", "Account not found.");
      return work({ ...adapter, session, state, account });
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary" });
  } catch (error) {
    if (error.code === 20) throw failure(503, "SUBSCRIPTION_TRANSACTIONS_REQUIRED", "Subscription updates require a transaction-capable database.");
    throw error;
  } finally { await session.endSession(); }
}

// Internal foundations share the existing lock/session; these exports expose no route.
export const withSubscriptionLifecycleTransaction = serialized;
export const subscriptionActivationFingerprint = fingerprint;

// Restore only a closed replacement's own chain. A cancellation advances
// generation and a successful collection permanently disqualifies the chain.
async function restoreRetryChain({ role, accountId, Payment, state, session }) {
  if (!state?.generation || state.pendingPayment) return;
  const owner = { [role]: accountId, provider: "bachs" };
  const closed = await Payment.findOne({ ...owner, activationGeneration: state.generation,
    status: "failed", "metadata.collectionClosed": true,
    $or: [{ "metadata.retryRoot": { $type: "string" } }, { "metadata.recoveryStartedAt": { $exists: true }, "metadata.switchSources.0": { $exists: true } }],
  }).session(session).lean();
  if (!closed) return;
  if (closed.metadata.switchSources?.length) {
    const sources = { ...owner, "metadata.switchedTo": closed.txRef };
    if (await Payment.exists({ ...sources, status: { $in: ["successful", "refunded"] } }).session(session)) return;
    const prior = await Payment.findOne({ ...sources, "metadata.collectionClosed": { $ne: true },
      status: { $in: ["pending", "failed"] }, transactionId: null, paidAt: null,
    }).sort({ activationGeneration: -1 }).session(session).lean();
    if (!prior) return;
    if (prior.type === "subscription_intro") {
      const attempt = await IntroOfferAttempt.updateOne({ role, account: accountId, payment: prior._id,
        switchedTo: closed.txRef, status: { $in: ["initializing", "ready", "unconfirmed"] },
      }, { $unset: { replacedBy: 1, switchedTo: 1 } }, { session });
      if (!attempt.matchedCount) return;
    }
    await Payment.updateOne({ _id: prior._id }, {
      $set: { activationGeneration: state.generation,
        "metadata.originalGeneration": prior.metadata.originalGeneration ?? prior.activationGeneration },
      $addToSet: { "metadata.closedReplacements": closed.txRef },
      $unset: { "metadata.replacedBy": 1, "metadata.retryRef": 1, "metadata.switchedTo": 1 },
    }, { session });
    state.pendingPayment = prior._id;
    await Lifecycle.updateOne({ _id: state._id }, { $set: { pendingPayment: prior._id } }, { session });
    return;
  }
  const chain = { ...owner, "metadata.retryRoot": closed.metadata.retryRoot };
  if (await Payment.exists({ ...chain, status: { $in: ["successful", "refunded"] } }).session(session)) return;
  const prior = await Payment.findOne({ ...chain, type: closed.type, plan: closed.plan,
    status: { $in: ["pending", "failed"] }, transactionId: null, paidAt: null,
    "metadata.replacedBy": { $exists: true }, "metadata.collectionClosed": { $ne: true },
  }).sort({ activationGeneration: -1 }).session(session).lean();
  if (!prior) return;
  if (prior.type === "subscription_intro") {
    const result = await IntroOfferAttempt.updateOne({ role, account: accountId, payment: prior._id,
      status: { $in: ["ready", "unconfirmed"] }, replacedBy: prior.metadata.replacedBy },
      { $unset: { replacedBy: 1 } }, { session });
    if (!result.matchedCount) return;
  }
  await Payment.updateOne({ _id: prior._id }, {
    $set: { activationGeneration: state.generation,
      "metadata.originalGeneration": prior.metadata.originalGeneration ?? prior.activationGeneration },
    $addToSet: { "metadata.closedReplacements": prior.metadata.replacedBy },
    $unset: { "metadata.replacedBy": 1, "metadata.retryRef": 1 },
  }, { session });
  state.pendingPayment = prior._id;
  await Lifecycle.updateOne({ _id: state._id }, { $set: { pendingPayment: prior._id } }, { session });
}

export async function releaseClosedCheckout(context, paymentId) {
  const { state, session } = context;
  if (String(state.pendingPayment) !== String(paymentId)) return;
  await Lifecycle.updateOne({ _id: state._id }, { $unset: { pendingPayment: 1, checkoutSwitch: 1 } }, { session });
  state.pendingPayment = null;
  state.checkoutSwitch = undefined;
  await restoreRetryChain(context);
}

// Call only under the account lifecycle transaction. A provider decline does
// not close a hosted link. Use durable evidence rather than pendingPayment,
// which is an activation pointer and can be cleared by cancellation.
export async function findUnresolvedSubscriptionPayment({ role, accountId, Payment, state, session, exceptPaymentId }) {
  // Also repair chains closed before restoration was introduced.
  await restoreRetryChain({ role, accountId, Payment, state, session });
  const recognized = [
    { activationGeneration: { $type: "number" } },
    { "metadata.introRenewalRef": { $exists: true } },
    ...(state?.pendingPayment ? [{ _id: state.pendingPayment }] : []),
  ];
  const rejectedIntroPayments = await IntroOfferAttempt.distinct("payment", {
    role, account: accountId, status: "rejected",
  }).session(session);
  return Payment.findOne({
    [role]: accountId, provider: { $in: ["flutterwave", "bachs"] },
    _id: { $nin: rejectedIntroPayments, ...(exceptPaymentId ? { $ne: exceptPaymentId } : {}) },
    "metadata.replacedBy": { $exists: false },
    "metadata.duplicateBilling": { $nin: ["canceled", "cancel_at_period_end"] },
    "metadata.collectionClosed": { $ne: true },
    $and: [
      { $or: recognized },
      { $or: [
        {
          status: { $in: ["pending", "failed"] },
          failureReason: { $ne: "discount_checkout_terminal" },
          $nor: [{
            status: "failed", activationOutcome: "intro_renewal_declined",
            "metadata.introRenewalRef": { $exists: true }, transactionId: { $type: "string", $ne: "" },
          }],
        },
        { status: "successful", activationOutcome: { $type: "string", $ne: "activated" } },
      ] },
    ],
  }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
}

export async function hasUnresolvedSubscriptionPayment(context) {
  const { role, accountId, session, exceptPaymentId } = context;
  if (await findUnresolvedSubscriptionPayment(context)) return true;
  if (await Cancellation.exists({ role, account: accountId, "bachsBilling.status": "pending" }).session(session)) return true;
  if (role === "employer" && await Downgrade.exists({
    role, account: accountId, status: "awaiting_payment", "providerUpgrade.subscriptionId": { $exists: true },
  }).session(session)) return true;
  // Older Intro records may carry an unresolved reference without an
  // activation pointer. A missing payment cannot prove it is safe to collect.
  return Boolean(await IntroOfferAttempt.exists({
    role, account: accountId,
    ...(exceptPaymentId ? { payment: { $ne: exceptPaymentId } } : {}),
    $or: [
      { replacedBy: { $exists: false }, status: { $in: ["initializing", "ready", "unconfirmed"] } },
      { "renewal.pendingRef": { $type: "string" } },
    ],
  }).session(session));
}

export async function requireNoUnresolvedSubscriptionPayment(context) {
  if (await hasUnresolvedSubscriptionPayment(context)) {
    throw failure(409, "SUBSCRIPTION_PAYMENT_UNRESOLVED", "Resolve the existing payment or checkout before starting another.");
  }
}

// Consume the refresh permission under the account lock. A replacement changes
// checkout selection only. Every provider reference remains independently payable.
export async function replaceCheckout(context, selection) {
  const { role, accountId, Payment, state, session } = context;
  const { retryRef, provider, type, plan, txRef, renewalPlan, amount, currency } = selection;
  if (selection.switchRef !== undefined) return consumeCheckoutSwitch(context, selection);
  if (retryRef === undefined) return {};
  const stale = () => failure(409, "SUBSCRIPTION_PAYMENT_UNRESOLVED", "Refresh payment status again before retrying.");
  if (typeof retryRef !== "string" || !retryRef || provider !== "bachs" || !state.pendingPayment) throw stale();
  const selected = await Payment.findById(state.pendingPayment).session(session).lean();
  const recovery = await recoveryWindow(selected, context);
  if (!recovery.canReplace) throw stale();
  const prior = await Payment.findOneAndUpdate({
    _id: state.pendingPayment, [role]: accountId, provider, type, plan,
    ...(type === "subscription" && { currency, amount: role === "talent" && amount === 5.99
      ? { $in: [1.99, amount] } : amount }),
    status: { $in: ["pending", "failed"] }, activationGeneration: state.generation,
    "metadata.retryRef": retryRef, "metadata.collectionClosed": { $ne: true },
    "metadata.replacedBy": { $exists: false },
  }, { $set: { "metadata.replacedBy": txRef }, $unset: { "metadata.retryRef": 1 } }, { session });
  if (!prior) throw stale();
  const retryRoot = prior.metadata?.retryRoot ?? prior.txRef;
  await Payment.updateOne({ _id: prior._id }, { $set: { "metadata.retryRoot": retryRoot } }, { session });
  if (type === "subscription_intro") {
    const updated = await IntroOfferAttempt.updateOne({ _id: prior.txRef, payment: prior._id, role, account: accountId,
      "consent.renewalPlan": renewalPlan,
      status: { $in: ["initializing", "ready", "unconfirmed"] } }, { $set: { replacedBy: txRef } }, { session });
    if (!updated.matchedCount) throw stale();
  }
  return { retryRoot, recoveryStartedAt: recovery.startedAt };
}

export async function canActivateCheckout(payment, { Payment, state, session }) {
  if (payment.activationGeneration === state.generation && String(state.pendingPayment) === String(payment._id)) return true;
  const root = payment.metadata?.retryRoot;
  if (!root || !state.pendingPayment || !payment.metadata.replacedBy) return false;
  return Boolean(await Payment.exists({ _id: state.pendingPayment, activationGeneration: state.generation,
    "metadata.retryRoot": root, status: { $in: ["pending", "failed"] } }).session(session));
}

export async function initiateSubscriptionCheckout({
  retryRef, switchRef,
  checkExisting,
  role,
  accountId,
  plan,
  txRef,
  amount,
  currency,
  provider = "flutterwave",
  paymentPlanId,
  providerProductId,
}) {
  target(role, accountId);

  // Validate provider-specific checkout configuration.
  const validProvider =
    provider === "flutterwave" || provider === "bachs";

  const validProviderConfiguration =
    provider === "flutterwave"
      ? Number.isSafeInteger(paymentPlanId) && paymentPlanId > 0
      : provider === "bachs"
        ? typeof providerProductId === "string" &&
          providerProductId.trim().length > 0 &&
          providerProductId.trim().length <= 200
        : false;

  if (
    !validProvider ||
    !validProviderConfiguration ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !/^[A-Z]{3}$/.test(currency || "")
  ) {
    throw failure(
      503,
      "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
      "Payment configuration is unavailable."
    );
  }

  // Observe permission before waiting for the writer lock. A checkout already
  // in flight when cancellation commits must not become a post-cancel checkout.
  const observed = generation(
    await Lifecycle.findById(key(role, accountId))
      .select("generation")
      .lean()
  );

  const existing = provider === "bachs" && retryRef === undefined && switchRef === undefined
    ? await checkExisting?.({ role, accountId, type: "subscription", plan }) : null;

  return serialized(
    role,
    accountId,
    async ({
      Account,
      Subscription,
      Payment,
      account,
      state,
      session,
      plans,
    }) => {
      if (generation(state) !== observed) {
        throw failure(
          409,
          "SUBSCRIPTION_CHECKOUT_STALE",
          "Subscription state changed. Start a new checkout deliberately."
        );
      }

      if (
        account.accountStatus !== "active" ||
        !account.isVerified
      ) {
        throw failure(
          403,
          "SUBSCRIPTION_CHECKOUT_DENIED",
          "An active account with confirmed email is required."
        );
      }

      if (!plans.includes(plan)) {
        throw failure(
          400,
          "SUBSCRIPTION_PLAN_INVALID",
          "Invalid subscription plan."
        );
      }

      const evidence = await loadSubscriptionEvidence({ role, accountId, session });
      const status = subscriptionStatusFromEvidence(evidence, { role });
      // Native Bachs billing can still collect after application access lapses.
      const bachsBillingUnresolved = evidence.subscription?.provider === "bachs" && !evidence.subscription.introOfferRef &&
        ["active", "past_due"].includes(evidence.subscription.status) && !evidence.subscription.endedAt;
      if (status.paidEligible || bachsBillingUnresolved) {
        throw failure(
          409,
          "SUBSCRIPTION_ALREADY_ACTIVE",
          "You already have an active subscription."
        );
      }

      if (
        state.pendingPayment &&
        await Payment.exists({
          _id: state.pendingPayment,
          status: "pending",
          "metadata.discountCheckoutAttemptId": {
            $exists: true,
          },
        }).session(session)
      ) {
        throw failure(
          409,
          "SUBSCRIPTION_DISCOUNT_CHECKOUT_PENDING",
          "Resume your existing discounted checkout before starting another payment."
        );
      }

      if (existing) {
        const match = String(state.pendingPayment) === String(existing.payment._id) &&
          await Payment.exists({ _id: state.pendingPayment, [role]: accountId, provider, plan, amount, currency,
            type: "subscription", activationGeneration: state.generation, status: { $in: ["pending", "failed"] },
            providerCheckoutId: existing.payment.providerCheckoutId, txRef: existing.payment.txRef,
            "metadata.providerProductId": providerProductId.trim(), "metadata.collectionClosed": { $ne: true },
            "metadata.replacedBy": { $exists: false },
          }).session(session);
        if (!match) throw failure(409, "SUBSCRIPTION_CHECKOUT_STALE", "Refresh payment status before continuing.");
        await requireNoUnresolvedSubscriptionPayment({ role, accountId, Payment, state, session, exceptPaymentId: state.pendingPayment });
        return { success: true, reused: true, provider, checkoutUrl: existing.checkoutUrl, txRef: existing.payment.txRef };
      }
      const retry = await replaceCheckout({ role, accountId, account, Subscription, Payment, state, session },
        { retryRef, switchRef, provider, type: "subscription", plan, txRef, amount, currency });
      await requireNoUnresolvedSubscriptionPayment({ role, accountId, Payment, state, session });

      const nextGeneration = generation(state) + 1;

      const providerMetadata =
        provider === "flutterwave"
          ? { paymentPlanId }
          : { providerProductId: providerProductId.trim() };

      const [payment] = await Payment.create(
        [
          {
            [role]: accountId,
            provider,
            txRef,
            amount,
            currency,
            plan,
            type: "subscription",
            status: "pending",
            activationGeneration: nextGeneration,
            metadata: {
              [role + "Id"]: String(accountId),
              plan,
              ...providerMetadata, ...retry,
              // The provider request times out at 20s. Bound the guard in case
              // this process exits before saving its response.
              ...(provider === "bachs" && { launchingUntil: new Date(Date.now() + 30000) }),
            },
          },
        ],
        { session }
      );

      await Lifecycle.updateOne(
        { _id: state._id },
        {
          $set: {
            generation: nextGeneration,
            pendingPayment: payment._id,
          },
        },
        { session }
      );

      await Account.updateOne(
        { _id: accountId },
        {
          $set: {
            selectedPlan: plan,
            paymentStatus: "pending",
          },
        },
        { session }
      );

      return {
        paymentId: String(payment._id),
        generation: nextGeneration,
        provider,
      };
    }
  );
}

// Free/pay-later selections update account tracking only.
// They never activate a subscription or authorize payment.
export async function selectUnpaidSubscription({
  role,
  accountId,
  plan,
}) {
  return serialized(
    role,
    accountId,
    async ({
      Account,
      Subscription,
      Payment,
      account,
      state,
      session,
    }) => {
      const validPlan =
        role === "talent"
          ? plan === "free"
          : role === "employer" &&
            adapters.employer.plans.includes(plan);

      if (!validPlan) {
        throw failure(
          400,
          "SUBSCRIPTION_PLAN_INVALID",
          "Invalid plan."
        );
      }

      if (
        account.accountStatus !== "active" ||
        !account.isVerified
      ) {
        throw failure(
          403,
          "SUBSCRIPTION_CHECKOUT_DENIED",
          "An active account with confirmed email is required."
        );
      }

      const activeStatuses =
        role === "talent"
          ? ["active", "past_due"]
          : ["active"];

      const existingSubscription = await Subscription.exists({
        [role]: accountId,
        status: { $in: activeStatuses },
      }).session(session);

      if (existingSubscription) {
        throw failure(
          409,
          "SUBSCRIPTION_ALREADY_ACTIVE",
          "An active subscription cannot be replaced by an unpaid selection."
        );
      }

      // Do not allow a free/pay-later selection to overwrite
      // an existing checkout that may still complete successfully.
      if (state.pendingPayment) {
        const previousPayment = await Payment.findOne({
          _id: state.pendingPayment,
          [role]: accountId,
        })
          .select("status")
          .session(session)
          .lean();

        if (
          previousPayment &&
          ["pending", "successful"].includes(previousPayment.status)
        ) {
          throw failure(
            409,
            "SUBSCRIPTION_CHECKOUT_PENDING",
            "Resolve your existing payment before changing your plan selection."
          );
        }

        if (
          !previousPayment ||
          ["failed", "refunded"].includes(previousPayment.status)
        ) {
          await Lifecycle.updateOne(
            { _id: state._id },
            {
              $set: {
                generation: generation(state) + 1,
                pendingPayment: null,
              },
            },
            { session }
          );
        } else {
          throw failure(
            409,
            "SUBSCRIPTION_PAYMENT_RECONCILIATION_REQUIRED",
            "The existing payment must be reconciled before changing your plan selection."
          );
        }
      }

      await Account.updateOne(
        { _id: accountId },
        {
          $set: {
            selectedPlan: plan,
            paymentStatus:
              role === "talent" ? "none" : "pending",
          },
        },
        { session }
      );
    }
  );
}

async function retainCharge(
  transaction,
  ownership = {},
  session = null,
  bindUnlinked = false
) {
  const provider = transaction?.provider || "flutterwave";
  const amount = Number(transaction?.amount);
  const transactionId = transaction?.id;
  const txRef = transaction?.tx_ref;

  if (
    !["flutterwave", "bachs"].includes(provider) ||
    !transactionId ||
    typeof txRef !== "string" ||
    !txRef ||
    transaction.status !== "successful" ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !/^[A-Z]{3}$/.test(transaction.currency || "")
  ) {
    throw failure(
      400,
      "SUBSCRIPTION_PAYMENT_VERIFICATION_FAILED",
      "Payment verification failed."
    );
  }

  // Preserve legacy Flutterwave IDs and namespace Bachs transactions.
  const id = `${provider}:${transactionId}`;

  const prior = await Charge.findById(id).session(session).lean();

  if (
    prior &&
    (
      prior.txRef !== txRef ||
      prior.amount !== amount ||
      prior.currency !== transaction.currency ||
      prior.payment &&
        ownership.payment &&
        String(prior.payment) !== String(ownership.payment) ||
      prior.role &&
        ownership.role &&
        prior.role !== ownership.role ||
      prior.account &&
        ownership.account &&
        String(prior.account) !== String(ownership.account)
    )
  ) {
    throw failure(
      409,
      "SUBSCRIPTION_PAYMENT_CONFLICT",
      "Payment evidence conflicts with an existing transaction."
    );
  }

  if (bindUnlinked && prior && !prior.payment) {
    await Charge.updateOne(
      { _id: id },
      { $set: ownership },
      { session }
    );
    return;
  }

  await Charge.updateOne(
    { _id: id },
    {
      $setOnInsert: {
        provider,
        transactionId: String(transactionId),
        txRef,
        amount,
        currency: transaction.currency,
        ...(provider === "flutterwave" && transaction.flw_ref
          ? { flwRef: transaction.flw_ref }
          : {}),
        ...ownership,
      },
    },
    { upsert: true, session }
  );
}
export const retainVerifiedSubscriptionCharge = retainCharge;
export const recordUnlinkedSubscriptionCharge = transaction => retainCharge(transaction, { outcome: "unlinked_requires_reconciliation" });

export async function reconcileEmployerBachsIdentity(accountId) {
  const observed = await Lifecycle.findById(key("employer", accountId)).lean();
  const current = await EmployerSubscription.findOne({ employer: accountId, provider: "bachs", status: "active" }).lean();
  if (!current?.lastTxRef || !current.lastTransactionId || !observed?.activePayment ||
      (current.providerSubscriptionId && current.providerCustomerId && current.providerProductId)) return false;
  const payment = await EmployerPayment.findOne({
    _id: observed.activePayment, employer: accountId, provider: "bachs", type: "subscription",
    status: "successful", txRef: current.lastTxRef, transactionId: current.lastTransactionId,
  }).lean();
  if (!payment || !linked(current, payment)) return false;
  const verified = await readBachsPendingPayment(payment).catch(() => null);
  const identity = verified?.transaction;
  if (verified?.status !== "successful" || identity.id !== payment.transactionId || !identity.providerSubscriptionId) return false;

  return serialized("employer", accountId, async ({ account, Subscription, Payment, state, session }) => {
    if (!account?.isVerified || generation(state) !== generation(observed) ||
        String(state.activePayment) !== String(payment._id)) return false;
    const fresh = await Subscription.findOne({ _id: current._id, employer: accountId, status: "active" }).session(session);
    const original = await Payment.findOne({
      _id: payment._id, employer: accountId, status: "successful", type: "subscription",
      txRef: payment.txRef, transactionId: payment.transactionId, providerCheckoutId: payment.providerCheckoutId,
      amount: payment.amount, currency: payment.currency, "metadata.providerProductId": payment.metadata.providerProductId,
    }).session(session);
    if (!original || !linked(fresh, original) || !await matchesBachsIdentityGeneration(original, state, session)) return false;
    return persistEmployerBachsIdentity(fresh, original, identity, session);
  });
}

async function matchesBachsIdentityGeneration(payment, state, session) {
  if (!payment.metadata?.upgradeRequest) return payment.activationGeneration === generation(state);
  return Boolean(await Downgrade.exists({
    _id: payment.metadata.upgradeRequest, account: payment.employer, role: "employer",
    payment: payment._id, status: "applied", providerUpgrade: null, appliedPlan: payment.plan,
    generation: payment.activationGeneration, appliedGeneration: generation(state),
  }).session(session));
}

async function persistEmployerBachsIdentity(subscription, payment, identity, session) {
  const { providerSubscriptionId, providerCustomerId } = identity;
  const providerProductId = payment.metadata?.providerProductId;
  if (!providerSubscriptionId || !providerCustomerId || !providerProductId ||
      (subscription.providerSubscriptionId && subscription.providerSubscriptionId !== providerSubscriptionId) ||
      (subscription.providerCustomerId && subscription.providerCustomerId !== providerCustomerId) ||
      (subscription.providerProductId && subscription.providerProductId !== providerProductId) ||
      (payment.metadata.bachsSubscriptionId && payment.metadata.bachsSubscriptionId !== providerSubscriptionId) ||
      (payment.metadata.bachsCustomerId && payment.metadata.bachsCustomerId !== providerCustomerId)) return false;
  subscription.set({ providerSubscriptionId, providerCustomerId, providerProductId });
  payment.set("metadata.bachsSubscriptionId", providerSubscriptionId);
  payment.set("metadata.bachsCustomerId", providerCustomerId);
  await subscription.save({ session });
  await payment.save({ session });
  return true;
}

export async function activateVerifiedSubscription({ role, paymentId, transaction }) {
  const { Payment } = adapterForRole(role);
  const owner = await Payment.findById(paymentId).select(`${role} metadata.discountCheckoutAttemptId`).lean();
  if (!owner) throw failure(404, "SUBSCRIPTION_PAYMENT_MISSING", "Payment not found.");
  const accountId = owner[role];
  const result = await serialized(role, accountId, async ({ Account, Subscription, Payment, account, state, session }) => {
    const payment = await Payment.findById(paymentId).session(session);
    if (payment.type === "subscription_intro" || payment.metadata?.introRenewalRef) {
      throw failure(400, "SUBSCRIPTION_INTRO_VERIFICATION_REQUIRED", "Intro payments and their renewals require dedicated verification.");
    }
    const amount = Number(transaction?.amount);
    const discounted = Boolean(payment.metadata?.discountCheckoutAttemptId);
    
    const provider = transaction?.provider || "flutterwave";

    const bachsEvidenceInvalid = payment.provider === "bachs" && (
      provider !== "bachs" ||
      !transaction.checkoutId ||
      String(transaction.checkoutId) !== String(payment.providerCheckoutId) ||
      !Array.isArray(transaction.productCart) ||
      transaction.productCart.length !== 1 ||
      transaction.productCart[0]?.product_id !==
        payment.metadata?.providerProductId
    );

    if (
      !["flutterwave", "bachs"].includes(provider) ||
      provider !== payment.provider ||
      !transaction?.id ||
      transaction.status !== "successful" ||
      transaction.tx_ref !== payment.txRef ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^[A-Z]{3}$/.test(transaction.currency || "") ||
      bachsEvidenceInvalid ||
      (!discounted && (
        transaction.currency !== payment.currency ||
        !Number.isFinite(payment.amount) ||
        payment.amount <= 0 ||
        amount < payment.amount
      ))
    ) {
      throw failure(
        400,
        "SUBSCRIPTION_PAYMENT_VERIFICATION_FAILED",
        "Payment verification failed."
      );
    }

    const ownership = { role, account: accountId, payment: payment._id };
    let discountReason = discounted ? discountedChargeOutcome(payment, transaction) : null;
    if (discounted && !discountReason && !["successful", "refunded"].includes(payment.status)) {
      discountReason = await redeemVerifiedDiscount({ payment, transaction, role, accountId, session });
    }
    await retainCharge(transaction, { ...ownership, outcome: discountReason || "verified" }, session, discounted);
    if (discountReason) {
      return { recorded: true, activated: false, reason: discountReason };
    }
    // A renewal may reuse the checkout reference but has a distinct transaction.
    // Preserve its evidence separately; it cannot overwrite the original payment.
    if (payment.transactionId && String(payment.transactionId) !== String(transaction.id)) {
      return { recorded: true, activated: false, reason: "renewal_requires_reconciliation" };
    }
    const current = await Subscription.findOne({ [role]: accountId }).session(session);
    if (["successful", "refunded"].includes(payment.status)) {
      if (role === "employer" && provider === "bachs" && payment.status === "successful" &&
          current?.status === "active" && linked(current, payment) &&
          String(state.activePayment) === String(payment._id) &&
          await matchesBachsIdentityGeneration(payment, state, session) &&
          (!current.providerSubscriptionId || !current.providerCustomerId || !current.providerProductId)) {
        await persistEmployerBachsIdentity(current, payment, transaction, session);
      }
      // Legacy successful records can be read/replayed but never grant access
      // afresh. No paidAt, period, references or account flags are rewritten.
      return { recorded: true, activated: payment.status === "successful" && Boolean(account?.isVerified) && linked(current, payment) &&
        subscriptionStatusFromEvidence(role === "employer" ? await loadSubscriptionEvidence({ role, accountId: account._id, session }) : { account, subscription: current, payment: linked(current, payment) ? payment : null }, { role }).paidEligible,
      reason: "already_recorded", replayed: true };
    }
    const now = new Date();
    payment.status = "successful";
    payment.paidAt = payment.paidAt || now;
    payment.transactionId = String(transaction.id);

    if (provider === "flutterwave") {
      payment.flwRef = transaction.flw_ref;

      payment.metadata = {
        ...(payment.metadata || {}),
        flutterwaveStatus: transaction.status,
        paymentType: transaction.payment_type,
        chargedAmount: transaction.charged_amount,
      };
    } else {
      payment.providerCheckoutId =
        transaction.checkoutId || payment.providerCheckoutId;

      payment.metadata = {
        ...(payment.metadata || {}),
        bachsCollectionStatus: transaction.status,
        ...(transaction.providerSubscriptionId && { bachsSubscriptionId: transaction.providerSubscriptionId }),

        ...(transaction.providerCustomerId
          ? {
              bachsCustomerId: transaction.providerCustomerId,
            }
          : {}),
      };
    }
    const upgradeId = role === "employer" && !discounted ? payment.metadata?.upgradeRequest : null;
    const upgrade = upgradeId ? await Downgrade.findById(upgradeId).session(session) : null;
    let upgradeEvidence, upgradeStatus, sourceSelection;
    if (upgradeId) {
      upgradeEvidence = await loadSubscriptionEvidence({ role, accountId: account._id, session });
      upgradeStatus = subscriptionStatusFromEvidence(upgradeEvidence, { role, now });
      sourceSelection = upgradeEvidence.subscription ? fingerprint(upgradeEvidence.subscription, state)
        : planRequestHash(["no-subscription", String(account._id).toLowerCase(), generation(state)]);
    }
    const validUpgrade = Boolean(upgrade && upgrade.executionPolicy === "payment-upgrade-v1" && upgrade.role === "employer" &&
      String(upgrade.account) === String(account._id) && String(upgrade.requestedBy) === String(account._id) && upgrade.actorRole === "employer" &&
      String(upgrade.payment) === String(payment._id) && upgrade.toPlan === payment.plan && ["awaiting_payment", "failed"].includes(upgrade.status) &&
      upgrade.generation === generation(state) && upgrade.activationFingerprint === sourceSelection && upgrade.fromPlan === upgradeStatus.effectivePlan &&
      employerPlanAction(upgrade.fromPlan, upgrade.toPlan) === "upgrade" &&
      ["active", "unpaid", "expired", "cancelled"].includes(upgradeStatus.status) && !["successful_payment_not_linked", "subscription_pending"].includes(upgradeStatus.reason));
    let reason;
    if (payment.metadata?.switchedTo) reason = "duplicate_checkout";
    else if (upgradeId && !validUpgrade) reason = "upgrade_source_changed";
    else if (
      payment.provider === "flutterwave"
        ? (!Number.isSafeInteger(payment.metadata?.paymentPlanId) ||
          payment.metadata.paymentPlanId <= 0)
        : payment.provider === "bachs"
          ? (typeof payment.metadata?.providerProductId !== "string" ||
            !payment.metadata.providerProductId.trim())
          : true
    ) reason = "invalid_checkout_evidence";
    else if (!adapters[role].plans.includes(payment.plan)) {
      reason = "invalid_checkout_evidence";
    }
    else if (payment.type !== "subscription") reason = "not_explicit_checkout";
    else if (!await canActivateCheckout(payment, { Payment, state, session })) {
      reason = payment.metadata?.retryRoot && await Payment.exists({ [role]: accountId,
        "metadata.retryRoot": payment.metadata.retryRoot, activationOutcome: "activated" }).session(session)
        ? "duplicate_checkout" : "superseded_checkout";
    }
    else if (account?.accountStatus !== "active" || !account.isVerified) reason = "account_unavailable";
    else if (!validUpgrade && current) {
      const evidence = await loadSubscriptionEvidence({ role, accountId, session });
      if (subscriptionStatusFromEvidence(evidence, { role, now }).paidEligible) reason = "newer_or_existing_activation";
    }
    if (reason && (payment.metadata?.retryRoot || payment.metadata?.switchedTo)) payment.set("metadata.refundReview", "pending");
    if (reason === "duplicate_checkout") payment.set("metadata.duplicateBilling", "pending");
    payment.activationOutcome = reason || "activated";
    await payment.save({ session });
    if (reason) {
      if (discounted || payment.metadata?.retryRoot || payment.metadata?.switchedTo) {
        await Charge.updateOne(
          { _id: `${provider}:${transaction.id}` },
          { $set: { outcome: reason } },
          { session }
        );
      }
      if (upgrade && upgrade.executionPolicy === "payment-upgrade-v1" && String(upgrade.account) === String(account._id) && String(upgrade.payment) === String(payment._id) && ["awaiting_payment", "failed"].includes(upgrade.status)) {
        upgrade.status = "superseded"; upgrade.outcome = "superseded"; upgrade.outcomeReason = reason; await upgrade.save({ session });
      }
      return { recorded: true, activated: false, reason };
    }
    const source = validUpgrade && provider === "bachs" && upgradeEvidence.subscription?.provider === "bachs"
      ? upgradeEvidence.subscription : null;
    const previousAgreement = source && upgradeEvidence.payment &&
      (source.introOfferRef || source.providerSubscriptionId);
    if (previousAgreement) {
      const original = await Payment.findOne({
        employer: accountId, provider: "bachs", status: "successful",
        ...(source.introOfferRef
          ? { txRef: source.introOfferRef, type: "subscription_intro" }
          : { _id: upgradeEvidence.payment._id, type: "subscription" }),
      }).session(session).lean();
      payment.set("metadata.previousBachsAgreement", {
        status: "pending", introRef: source.introOfferRef, sourcePayment: upgradeEvidence.payment._id,
        ...(source.introOfferRef && { introPayment: original?._id }),
        transactionId: original?.transactionId, checkoutId: original?.providerCheckoutId,
        subscriptionId: source.providerSubscriptionId ?? original?.metadata?.bachsSubscriptionId,
        customerId: source.providerCustomerId, productId: source.providerProductId,
      });
      await payment.save({ session });
    }
    const subscription = await writeSubscriptionPeriod({
      role, account, Account, Subscription, session, now, plan: payment.plan, provider: payment.provider,
      billing: {
      lastTxRef: payment.txRef,
      lastTransactionId: payment.transactionId,

      ...(provider === "flutterwave" && role === "talent"
        ? {
            flutterwavePlanId: String(payment.metadata.paymentPlanId),
            flutterwaveCustomerEmail: account.email,
          }
        : {}),

      ...(provider === "bachs"
      ? {
          providerProductId:
            payment.metadata.providerProductId,

          ...(payment.metadata.bachsCurrentPeriodStart &&
            payment.metadata.bachsCurrentPeriodEnd
            ? {
                currentPeriodStart: new Date(
                  payment.metadata.bachsCurrentPeriodStart
                ),
                currentPeriodEnd: new Date(
                  payment.metadata.bachsCurrentPeriodEnd
                ),
              }
            : {}),

          providerCustomerId:
            transaction.providerCustomerId ||
            payment.metadata.bachsCustomerId ||
            undefined,

          providerSubscriptionId:
            transaction.providerSubscriptionId ||
            payment.metadata.bachsSubscriptionId ||
            undefined,

          ...(payment.metadata.bachsStatus
            ? { providerStatus: payment.metadata.bachsStatus }
            : {}),

          ...(payment.metadata.bachsSubscriptionEventCreatedAt
            ? {
                providerEventCreatedAt:
                  payment.metadata.bachsSubscriptionEventCreatedAt,
              }
            : {}),

          ...(payment.metadata.bachsSubscriptionEventId
            ? {
                providerEventId:
                  payment.metadata.bachsSubscriptionEventId,
              }
            : {}),
        }
      : {}),
    },
    });
    await Lifecycle.updateOne({ _id: state._id }, { $unset: { checkoutSwitch: 1 }, $set: { activePayment: payment._id, pendingPayment: null,
      ...(validUpgrade ? { generation: generation(state) + 1 } : {}) } }, { session });
    if (validUpgrade) {
      upgrade.status = "applied"; upgrade.outcome = "applied"; upgrade.appliedPlan = payment.plan;
      upgrade.actualEffectiveAt = now; upgrade.appliedGeneration = generation(state) + 1; upgrade.outcomeReason = undefined;
      await upgrade.save({ session });
    }
    await recordSubscriptionConfirmation({ role, account, payment, subscription, session });
    return { recorded: true, activated: true, reason: "activated", previousAgreementPending: Boolean(previousAgreement) };
  }, { allowMissingAccount: Boolean(owner.metadata?.discountCheckoutAttemptId) });
  if (result.reason === "duplicate_checkout") await reconcileDuplicateBilling(role, paymentId);
  if (result.previousAgreementPending) {
    try { await reconcileHostedUpgradeBilling(paymentId); }
    catch { /* Billing reconciliation retries independently of entitlement activation. */ }
  }
  // withTransaction has committed before any provider call. Replays can recover
  // an existing pending event but never create emails for legacy activations.
  if (result.activated) {
    try { await dispatchSubscriptionConfirmation(confirmationId(role, paymentId)); }
    catch { /* Email/database delivery failure cannot undo or fail activation. */ }
  }
  return result;
}


const bachsSubscriptionStatus = {
  active: "active",
  past_due: "past_due",
  unpaid: "past_due",
  trialing: "pending",
  paused: "past_due",
  canceled: "canceled",
};

const validProviderDate = value => {
  if (!value) return null;

  const date = new Date(value);

  return Number.isFinite(date.getTime()) ? date : null;
};

const amountInCents = value => {
  const amount = Number(value);

  return Number.isFinite(amount) && amount > 0
    ? Math.round(amount * 100)
    : null;
};

const moneyInCents = value => {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const amount = Number(value);

  return Number.isFinite(amount) && amount >= 0
    ? Math.round((amount + Number.EPSILON) * 100)
    : null;
};

const bachsRemoteProductId = subscription =>
  subscription?.product?.id ||
  subscription?.product_id ||
  subscription?.items?.[0]?.product?.id ||
  null;

function bachsRemoteMatchesUpgrade(subscription, operation, plan) {
  const expected = EMPLOYER_PLANS[plan];

  return Boolean(
    subscription &&
    subscription.id === operation.subscriptionId &&
    bachsRemoteProductId(subscription) === operation.toProductId &&
    subscription.currency === expected?.currency &&
    moneyInCents(subscription.amount) === moneyInCents(expected?.amount) &&
    subscription.billing_cycle?.interval === "month" &&
    Number(subscription.billing_cycle?.frequency) === 1 &&
    Number(subscription.quantity) === 1
  );
}

function isPotentialUpgradeInvoice(data, request, eventCreatedAt) {
  const source = EMPLOYER_PLANS[request.fromPlan];
  const target = EMPLOYER_PLANS[request.toPlan];

  const sourceMinor = moneyInCents(source?.amount);
  const targetMinor = moneyInCents(target?.amount);
  const subtotalMinor = moneyInCents(data?.subtotal ?? data?.total);

  const difference = targetMinor - sourceMinor;
  const startedAt = validProviderDate(
    request.providerUpgrade?.requestStartedAt
  );
  const eventDate = validProviderDate(eventCreatedAt);

  return Boolean(
    source &&
    target &&
    source.currency === target.currency &&
    data?.currency === target.currency &&
    Number.isSafeInteger(difference) &&
    difference > 0 &&
    subtotalMinor !== null &&
    subtotalMinor > 0 &&
    subtotalMinor <= difference &&
    startedAt &&
    eventDate &&
    eventDate.getTime() >= startedAt.getTime() - 60_000
  );
}

async function syncBachsUpgradeSubscription({
  data,
  eventId,
  eventCreatedAt,
  eventType,
}) {
  if (
    eventType !== "customer.subscription.updated" ||
    typeof eventId !== "string" ||
    !eventId ||
    typeof data?.subscription_id !== "string" ||
    typeof data?.product_id !== "string"
  ) {
    return null;
  }

  const records = await Downgrade.find({
    role: "employer",
    requestVersion: 2,
    actionType: "upgrade",
    executionPolicy: "payment-upgrade-v1",
    status: "awaiting_payment",
    "providerUpgrade.subscriptionId": data.subscription_id,
    "providerUpgrade.toProductId": data.product_id,
  }).limit(2).lean();

  if (!records.length) return null;

  if (records.length !== 1) {
    return {
      synced: false,
      reason: "ambiguous_bachs_upgrade_request",
    };
  }

  const snapshot = records[0];
  const accountId = String(snapshot.account);
  const operation = snapshot.providerUpgrade;
  const eventDate = validProviderDate(eventCreatedAt);
  const expected = EMPLOYER_PLANS[snapshot.toPlan];

  if (
    !eventDate ||
    !expected ||
    data.currency !== expected.currency ||
    moneyInCents(data.amount) !== moneyInCents(expected.amount) ||
    data.billing_cycle?.interval !== "month" ||
    Number(data.billing_cycle?.frequency) !== 1 ||
    Number(data.quantity) !== 1
  ) {
    return {
      synced: false,
      reason: "upgrade_subscription_evidence_mismatch",
    };
  }

  return serialized("employer", accountId, async ({
    Subscription,
    state,
    session,
  }) => {
    const request = await Downgrade.findById(snapshot._id)
      .session(session);

    const current = await Subscription.findOne({
      employer: accountId,
      provider: "bachs",
      providerSubscriptionId: data.subscription_id,
    }).session(session);

    if (!request || !current) {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_subscription_not_linked",
      };
    }

    if (request.status === "applied") {
      return {
        synced: true,
        replayed: true,
        reason: "upgrade_already_applied",
      };
    }

    if (request.status !== "awaiting_payment") {
      return {
        synced: true,
        reason: "upgrade_no_longer_pending",
      };
    }

    const op = request.providerUpgrade;

    if (
      (state.generation || 0) !== request.generation ||
      current.status !== "active" ||
      current.providerStatus !== "active" ||
      current.plan !== request.fromPlan ||
      current.providerProductId !== op.fromProductId ||
      !op.customerId ||
      current.providerCustomerId !== op.customerId ||
      current.providerCustomerId !== data.customer?.customer_id
    ) {
      request.status = "superseded";
      request.outcome = "superseded";
      request.outcomeReason =
        "Subscription changed before the Bachs upgrade was reconciled.";

      await request.save({ session });

      return {
        synced: true,
        reason: "upgrade_source_changed",
      };
    }

    const previousEventDate = validProviderDate(
      op.subscriptionEventCreatedAt
    );

    if (previousEventDate && previousEventDate >= eventDate) {
      return {
        synced: true,
        replayed: true,
        reason: "older_or_duplicate_upgrade_subscription_event",
      };
    }

    op.subscriptionEventId = eventId;
    op.subscriptionEventCreatedAt = eventDate;
    op.subscriptionProductId = data.product_id;
    op.requestStatus = "accepted";
    op.requestRespondedAt = op.requestRespondedAt || new Date();

    await request.save({ session });

    return {
      synced: true,
      activated: false,
      upgradePending: true,
      reason: "awaiting_upgrade_invoice",
    };
  });
}

export async function syncBachsUpgradeInvoiceCreated({
  data,
  eventId,
  eventCreatedAt,
}) {
  const invoiceId = data?.invoice_id;
  const subscriptionId = data?.subscription?.subscription_id;
  const customerId = data?.customer?.customer_id;
  const eventDate = validProviderDate(eventCreatedAt);

  // Ordinary subscription invoices are handled by the normal invoice flow.
  if (
    typeof invoiceId !== "string" ||
    typeof subscriptionId !== "string"
  ) {
    return null;
  }

  const records = await Downgrade.find({
    role: "employer",
    requestVersion: 2,
    actionType: "upgrade",
    executionPolicy: "payment-upgrade-v1",
    status: "awaiting_payment",
    "providerUpgrade.subscriptionId": subscriptionId,
  }).limit(2).lean();

  if (!records.length) return null;

  if (records.length !== 1) {
    return {
      synced: false,
      reason: "ambiguous_upgrade_invoice_owner",
    };
  }

  const snapshot = records[0];
  const operation = snapshot.providerUpgrade;

  if (!isPotentialUpgradeInvoice(data, snapshot, eventCreatedAt)) {
    return null;
  }

  if (operation.invoiceId && operation.invoiceId !== invoiceId) {
    return null;
  }

  const totalMinor = moneyInCents(data.total);
  const paidMinor = moneyInCents(data.amount_paid);
  const remainingMinor = moneyInCents(data.amount_remaining);

  if (
    !eventDate ||
    typeof eventId !== "string" ||
    !eventId ||
    !customerId ||
    !["open", "draft"].includes(data.status) ||
    totalMinor === null ||
    totalMinor <= 0 ||
    paidMinor === null ||
    remainingMinor === null ||
    totalMinor !== paidMinor + remainingMinor ||
    remainingMinor <= 0 ||
    data.currency !== EMPLOYER_PLANS[snapshot.toPlan]?.currency
  ) {
    return {
      synced: false,
      reason: "invalid_upgrade_invoice_created_evidence",
    };
  }

  const accountId = String(snapshot.account);

  const current = await EmployerSubscription.findOne({
    employer: accountId,
    provider: "bachs",
    providerSubscriptionId: subscriptionId,
  }).lean();

  if (!current) {
    return {
      synced: false,
      retryable: true,
      reason: "upgrade_subscription_not_linked_yet",
    };
  }

  if (
    !operation.customerId ||
    current.status !== "active" ||
    current.providerStatus !== "active" ||
    current.providerCustomerId !== operation.customerId ||
    current.providerCustomerId !== customerId
  ) {
    return {
      synced: false,
      reason: "upgrade_invoice_customer_mismatch",
    };
  }

  let remote;

  try {
    remote = await getBachsSubscription(subscriptionId);
  } catch {
    return {
      synced: false,
      retryable: true,
      reason: "upgrade_subscription_remote_verification_unavailable",
    };
  }

  if (
    !bachsRemoteMatchesUpgrade(remote, operation, snapshot.toPlan) ||
    remote.customer?.customer_id !== customerId
  ) {
    return {
      synced: false,
      retryable: true,
      reason: "upgrade_subscription_update_not_yet_confirmed",
    };
  }

  return serialized("employer", accountId, async ({
    Subscription,
    state,
    session,
  }) => {
    const request = await Downgrade.findById(snapshot._id)
      .session(session);

    const subscription = await Subscription.findOne({
      employer: accountId,
      provider: "bachs",
      providerSubscriptionId: subscriptionId,
    }).session(session);

    if (!request || !subscription) {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_invoice_owner_changed",
      };
    }

    if (request.status !== "awaiting_payment") {
      return {
        synced: true,
        reason: "upgrade_no_longer_pending",
      };
    }

    const op = request.providerUpgrade;

    if (op.invoiceId && op.invoiceId !== invoiceId) {
      return {
        synced: false,
        reason: "upgrade_invoice_conflict",
      };
    }

    if (
      (state.generation || 0) !== request.generation ||
      subscription.status !== "active" ||
      subscription.providerStatus !== "active" ||
      subscription.plan !== request.fromPlan ||
      subscription.providerProductId !== op.fromProductId ||
      !op.customerId ||
      subscription.providerCustomerId !== op.customerId ||
      subscription.providerCustomerId !== customerId
    ) {
      request.status = "superseded";
      request.outcome = "superseded";
      request.outcomeReason =
        "Subscription changed before the upgrade invoice was reconciled.";

      await request.save({ session });

      return {
        synced: true,
        reason: "upgrade_source_changed",
      };
    }

    const previousEventDate = validProviderDate(
      op.invoiceCreatedEventAt
    );

    if (previousEventDate && previousEventDate >= eventDate) {
      return {
        synced: true,
        replayed: true,
        reason: "duplicate_upgrade_invoice_created",
      };
    }

    op.invoiceId = invoiceId;
    op.invoiceStatus = data.status;
    op.invoiceCurrency = data.currency;
    op.invoiceTotalMinor = totalMinor;
    op.invoicePaidMinor = paidMinor;
    op.invoiceRemainingMinor = remainingMinor;
    op.invoiceCreatedEventId = eventId;
    op.invoiceCreatedEventAt = eventDate;
    op.requestStatus = "accepted";

    await request.save({ session });

    return {
      synced: true,
      invoiceRecorded: true,
      invoiceId,
      reason: "upgrade_invoice_recorded",
    };
  });
}

async function syncBachsUpgradeInvoice({
  data,
  eventId,
  eventCreatedAt,
  eventType,
}) {
  const isPaid = eventType === "invoice.paid";
  const isFailed = eventType === "invoice.payment_failed";

  if (!isPaid && !isFailed) return null;

  const invoiceId = data?.invoice_id;
  const subscriptionId = data?.subscription?.subscription_id;
  const customerId = data?.customer?.customer_id;
  const eventDate = validProviderDate(eventCreatedAt);

  if (
    typeof invoiceId !== "string" ||
    typeof subscriptionId !== "string"
  ) {
    return null;
  }

  let snapshot = await Downgrade.findOne({
    role: "employer",
    executionPolicy: "payment-upgrade-v1",
    "providerUpgrade.invoiceId": invoiceId,
  }).lean();

  if (!snapshot) {
    const pending = await Downgrade.find({
      role: "employer",
      executionPolicy: "payment-upgrade-v1",
      status: "awaiting_payment",
      "providerUpgrade.subscriptionId": subscriptionId,
    }).limit(2).lean();

    if (
      pending.length === 1 &&
      !pending[0].providerUpgrade.invoiceId &&
      isPotentialUpgradeInvoice(data, pending[0], eventCreatedAt)
    ) {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_invoice_created_event_not_processed",
      };
    }

    return null;
  }

  if (snapshot.status === "applied") {
    return {
      synced: true,
      replayed: true,
      upgradeApplied: true,
      invoiceId,
    };
  }

  if (snapshot.status !== "awaiting_payment") {
    return {
      synced: true,
      reason: "upgrade_no_longer_pending",
    };
  }

  const operation = snapshot.providerUpgrade;
  const accountId = String(snapshot.account);

  const totalMinor = moneyInCents(data.total);
  const paidMinor = moneyInCents(data.amount_paid);
  const remainingMinor = moneyInCents(data.amount_remaining);

  if (
    !eventDate ||
    !eventId ||
    data.invoice_id !== operation.invoiceId ||
    data.subscription?.subscription_id !== operation.subscriptionId ||
    data.currency !== operation.invoiceCurrency ||
    totalMinor === null ||
    paidMinor === null ||
    remainingMinor === null ||
    totalMinor !== paidMinor + remainingMinor ||
    totalMinor !== operation.invoiceTotalMinor
  ) {
    return {
      synced: false,
      reason: "upgrade_invoice_evidence_mismatch",
    };
  }

  if (
    !operation.invoiceCreatedEventAt ||
    eventDate < new Date(operation.invoiceCreatedEventAt)
  ) {
    return {
      synced: false,
      retryable: true,
      reason: "upgrade_invoice_created_event_not_ready",
    };
  }

  if (
    isPaid &&
    (
      data.status !== "paid" ||
      paidMinor !== totalMinor ||
      remainingMinor !== 0
    )
  ) {
    return {
      synced: false,
      reason: "upgrade_invoice_not_fully_paid",
    };
  }

  if (
    isFailed &&
    (
      data.status !== "open" ||
      remainingMinor <= 0 ||
      paidMinor >= totalMinor
    )
  ) {
    return {
      synced: false,
      reason: "upgrade_invoice_failure_evidence_invalid",
    };
  }

    if (
      !operation.customerId ||
      !customerId ||
      customerId !== operation.customerId
    ) {
    return {
      synced: false,
      reason: "upgrade_invoice_customer_mismatch",
    };
  }

  let remote = null;

  if (isPaid) {
    try {
      remote = await getBachsSubscription(operation.subscriptionId);
    } catch {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_subscription_remote_verification_unavailable",
      };
    }

    if (
      !bachsRemoteMatchesUpgrade(remote, operation, snapshot.toPlan) ||
      remote.status !== "active" ||
      remote.customer?.customer_id !== customerId
    ) {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_subscription_not_confirmed_active",
      };
    }
  }

  return serialized("employer", accountId, async ({
    Account,
    Subscription,
    state,
    session,
  }) => {
    const request = await Downgrade.findById(snapshot._id)
      .session(session);

    const current = await Subscription.findOne({
      employer: accountId,
      provider: "bachs",
      providerSubscriptionId: operation.subscriptionId,
    }).session(session);

    if (!request || !current) {
      return {
        synced: false,
        retryable: true,
        reason: "upgrade_subscription_not_linked",
      };
    }

    if (request.status === "applied") {
      return {
        synced: true,
        replayed: true,
        upgradeApplied: true,
      };
    }

    if (request.status !== "awaiting_payment") {
      return {
        synced: true,
        reason: "upgrade_no_longer_pending",
      };
    }

    const op = request.providerUpgrade;

    if (
      (state.generation || 0) !== request.generation ||
      current.status !== "active" ||
      current.providerStatus !== "active" ||
      current.plan !== request.fromPlan ||
      current.providerProductId !== op.fromProductId ||
      !op.customerId ||
      current.providerCustomerId !== op.customerId ||
      current.providerCustomerId !== customerId
    ) {
      request.status = "superseded";
      request.outcome = "superseded";
      request.outcomeReason =
        "Subscription changed before the upgrade invoice was paid.";

      await request.save({ session });

      return {
        synced: true,
        reason: "upgrade_source_changed",
      };
    }

    if (isFailed) {
      // Keep the old QNDUIT plan. Bachs may retry this invoice.
      op.invoiceStatus = "open";
      op.invoicePaidMinor = paidMinor;
      op.invoiceRemainingMinor = remainingMinor;
      op.invoiceFailedEventId = eventId;
      op.invoiceFailedEventAt = eventDate;

      await request.save({ session });

      return {
        synced: true,
        paid: false,
        upgradeApplied: false,
        reason: "upgrade_invoice_payment_failed",
      };
    }

    const now = new Date();
    const nextGeneration = (state.generation || 0) + 1;

    current.plan = request.toPlan;
    current.providerProductId = op.toProductId;
    current.providerStatus = "active";
    current.status = "active";
    current.providerEventCreatedAt = eventDate;
    current.providerEventId = eventId;

    await current.save({ session });

    await Account.updateOne(
      { _id: accountId },
      {
        $set: {
          selectedPlan: request.toPlan,
          paymentStatus: "active",
          ...(current.currentPeriodEnd
            ? { planExpiresAt: current.currentPeriodEnd }
            : {}),
        },
      },
      { session }
    );

    await Lifecycle.updateOne(
      { _id: state._id },
      { $set: { generation: nextGeneration } },
      { session }
    );

    op.invoiceStatus = "paid";
    op.invoicePaidMinor = paidMinor;
    op.invoiceRemainingMinor = 0;
    op.invoicePaidEventId = eventId;
    op.invoicePaidEventAt = eventDate;

    request.status = "applied";
    request.outcome = "applied";
    request.appliedPlan = request.toPlan;
    request.actualEffectiveAt = now;
    request.appliedGeneration = nextGeneration;
    request.outcomeReason = undefined;

    await request.save({ session });

    return {
      synced: true,
      paid: true,
      upgradeApplied: true,
      plan: request.toPlan,
      invoiceId,
      reason: "employer_upgrade_applied",
    };
  });
}

export async function syncBachsSubscription({
  data,
  eventId,
  eventCreatedAt,
  eventType,
}) {
  const upgradeResult = await syncBachsUpgradeSubscription({
    data,
    eventId,
    eventCreatedAt,
    eventType,
  });

  if (upgradeResult) return upgradeResult;

  const native = data?.subscription_id && await TalentSubscription.findOne({
    provider: "bachs", providerSubscriptionId: data.subscription_id, introOfferRef: { $type: "string" },
  }).select("+introOfferRef").lean();
  if (native) {
    const offer = await IntroOfferAttempt.findOne({
      _id: native.introOfferRef, bachsTrialProductId: native.providerProductId,
    }).lean();
    if (offer?.bachsTrialProductId) {
      if (data.customer?.customer_id !== native.providerCustomerId || data.product_id !== native.providerProductId) {
        return { synced: false, reason: "native_trial_subscription_identity_mismatch" };
      }
      if (data.cancel_at_period_end === true || data.status === "canceled") {
        await serialized("talent", native.talent, async ({ Subscription, session }) => {
          const current = await Subscription.findOne({
            _id: native._id, provider: "bachs", providerSubscriptionId: data.subscription_id,
            introOfferRef: offer._id,
          }).session(session);
          if (!current) return;
          current.cancelAtPeriodEnd = true;
          current.canceledAt ??= validProviderDate(data.canceled_at) ?? validProviderDate(eventCreatedAt);
          await current.save({ session });
          await IntroOfferAttempt.updateOne({ _id: offer._id, "renewal.stoppedAt": { $exists: false } }, {
            $set: { "renewal.stoppedAt": current.canceledAt }, $unset: { "renewal.dueAt": "" },
          }, { session });
        });
      }
      return { synced: true, reason: "native_trial_access_uses_verified_checkout_and_invoices" };
    }
  }

  const metadata = data?.metadata || {};

  const role = metadata.role;
  const accountId = String(metadata.accountId || "").toLowerCase();
  const txRef = metadata.txRef;
  const plan = metadata.plan;

  if (
    !Object.hasOwn(adapters, role) ||
    !/^[a-f\d]{24}$/i.test(accountId) ||
    typeof txRef !== "string" ||
    !txRef ||
    typeof plan !== "string" ||
    typeof data?.subscription_id !== "string" ||
    !data.subscription_id ||
    typeof data?.customer?.customer_id !== "string" ||
    !data.customer.customer_id ||
    typeof data?.product_id !== "string" ||
    !data.product_id
  ) {
    return {
      synced: false,
      reason: "invalid_subscription_identity",
    };
  }

  const providerStatus = data.status;
  const mappedStatus = bachsSubscriptionStatus[providerStatus];

  if (!mappedStatus) {
    return {
      synced: false,
      reason: "unsupported_bachs_subscription_status",
    };
  }

  const periodStart = validProviderDate(data.current_period_start);
  const periodEnd = validProviderDate(data.current_period_end);
  const providerEventDate = validProviderDate(eventCreatedAt);

  if (
    !periodStart ||
    !periodEnd ||
    periodEnd <= periodStart ||
    !providerEventDate
  ) {
    return {
      synced: false,
      reason: "invalid_subscription_period",
    };
  }

  const { Payment } = adapterForRole(role);

  const ownerPayment = await Payment.findOne({
    [role]: accountId,
    provider: "bachs",
    txRef,
    plan,
  }).select("_id amount currency metadata providerCheckoutId status").lean();

  if (!ownerPayment) {
    return {
      synced: false,
      reason: "matching_checkout_not_found",
    };
  }

  const expectedProductId =
    ownerPayment.metadata?.providerProductId;

  if (
    !expectedProductId ||
    expectedProductId !== data.product_id ||
    data.currency !== ownerPayment.currency ||
    amountInCents(data.amount) !== amountInCents(ownerPayment.amount)
  ) {
    return {
      synced: false,
      reason: "subscription_product_or_price_mismatch",
    };
  }

  if (
    data.billing_cycle?.interval !== "month" ||
    Number(data.billing_cycle?.frequency) !== 1 ||
    Number(data.quantity) !== 1
  ) {
    return {
      synced: false,
      reason: "unexpected_subscription_billing_cycle",
    };
  }

  return serialized(
    role,
    accountId,
    async ({
      Account,
      Subscription,
      Payment,
      account,
      state,
      session,
    }) => {
      const payment = await Payment.findById(ownerPayment._id)
        .session(session);

      if (
        !payment ||
        payment.provider !== "bachs" ||
        payment.txRef !== txRef ||
        payment.plan !== plan ||
        payment.metadata?.providerProductId !== data.product_id
      ) {
        return {
          synced: false,
          reason: "checkout_ownership_changed",
        };
      }

      const current = await Subscription.findOne({
        [role]: accountId,
      }).session(session);

      const previousPaymentEventDate = validProviderDate(
        payment.metadata?.bachsSubscriptionEventCreatedAt
      );

      if (
        previousPaymentEventDate &&
        previousPaymentEventDate >= providerEventDate
      ) {
        return {
          synced: true,
          replayed: true,
          reason: "older_or_duplicate_subscription_event",
        };
      }

      if (
        payment.metadata?.bachsSubscriptionId &&
        payment.metadata.bachsSubscriptionId !== data.subscription_id
      ) {
        return {
          synced: false,
          reason: "subscription_identity_conflict",
        };
      }

      const currentPaymentMatches = Boolean(
        current && linked(current, payment)
      );

      if (currentPaymentMatches) {
        if (
          current.provider !== "bachs" ||
          (
            current.providerSubscriptionId &&
            current.providerSubscriptionId !== data.subscription_id
          )
        ) {
          return {
            synced: false,
            reason: "subscription_identity_conflict",
          };
        }

        if (
          current.providerEventCreatedAt &&
          current.providerEventCreatedAt >= providerEventDate
        ) {
          return {
            synced: true,
            replayed: true,
            reason: "older_or_duplicate_subscription_event",
          };
        }
      }

      payment.metadata = {
        ...(payment.metadata || {}),
        bachsSubscriptionId: data.subscription_id,
        bachsCustomerId: data.customer.customer_id,
        bachsProductId: data.product_id,
        bachsStatus: providerStatus,
        bachsCurrentPeriodStart: periodStart,
        bachsCurrentPeriodEnd: periodEnd,
        bachsCancelAtPeriodEnd: Boolean(data.cancel_at_period_end),
        bachsCanceledAt: validProviderDate(data.canceled_at),
        bachsSubscriptionEventId: eventId,
        bachsSubscriptionEventCreatedAt: providerEventDate,
      };

      await payment.save({ session });

      if (!currentPaymentMatches) {
        return {
          synced: true,
          activated: false,
          reason: "awaiting_verified_initial_payment",
        };
      }

      if (current.status === "canceled" && await Cancellation.exists({
        role, account: accountId, subscription: current._id, lastTxRef: current.lastTxRef,
        lastTransactionId: current.lastTransactionId, "bachsBilling.status": { $exists: true },
      }).session(session)) {
        return { synced: true, activated: false, reason: "subscription_canceled_by_customer" };
      }

      current.providerSubscriptionId = data.subscription_id;
      current.providerCustomerId = data.customer.customer_id;
      current.providerProductId = data.product_id;
      current.providerStatus = providerStatus;
      current.providerEventCreatedAt = providerEventDate;
      current.providerEventId = eventId;

      current.status = mappedStatus;
      current.currentPeriodStart = periodStart;
      current.currentPeriodEnd = periodEnd;
      current.cancelAtPeriodEnd = Boolean(data.cancel_at_period_end);
      current.canceledAt = validProviderDate(data.canceled_at);

      await current.save({ session });

      await Account.updateOne(
        { _id: accountId },
        {
          $set: {
            selectedPlan: mappedStatus === "canceled" ? "free" : plan,

            paymentStatus: mappedStatus === "canceled"
              ? "cancelled"
              : mappedStatus === "active"
                ? "active"
                : mappedStatus === "past_due"
                  ? "past_due"
                  : "pending",

            ...(role === "talent"
              ? { publicProfileEnabled: mappedStatus === "active" }
              : { planExpiresAt: periodEnd }),
          },
        },
        { session }
      );

      return {
        synced: true,
        activated: mappedStatus === "active",
        subscriptionId: data.subscription_id,
      };
    }
  );
}

async function findBachsInvoiceSubscription(subscriptionId) {
  const [talentSubscription, employerSubscription] =
    await Promise.all([
      TalentSubscription.findOne({
        provider: "bachs",
        providerSubscriptionId: subscriptionId,
      }).lean(),

      EmployerSubscription.findOne({
        provider: "bachs",
        providerSubscriptionId: subscriptionId,
      }).lean(),
    ]);

  const matches = [];

  if (talentSubscription) {
    matches.push({
      role: "talent",
      subscription: talentSubscription,
    });
  }

  if (employerSubscription) {
    matches.push({
      role: "employer",
      subscription: employerSubscription,
    });
  }

  return matches;
}

export async function syncBachsInvoice({
  data,
  eventId,
  eventCreatedAt,
  eventType,
}) {
  const isPaid = eventType === "invoice.paid";
  const isFailed = eventType === "invoice.payment_failed";

  const invoiceId = data?.invoice_id;
  const subscriptionId = data?.subscription?.subscription_id;
  const customerId = data?.customer?.customer_id;

  const providerEventDate = validProviderDate(eventCreatedAt);

  const periodStart = validProviderDate(data?.period_start);
  const periodEnd = validProviderDate(data?.period_end);

  const totalMinor = moneyInCents(data?.total);
  const paidMinor = moneyInCents(data?.amount_paid);
  const remainingMinor = moneyInCents(data?.amount_remaining);

  const upgradeResult = await syncBachsUpgradeInvoice({
    data,
    eventId,
    eventCreatedAt,
    eventType,
  });

  if (upgradeResult) return upgradeResult;
  
  if (
    (!isPaid && !isFailed) ||
    typeof eventId !== "string" ||
    !eventId ||
    typeof invoiceId !== "string" ||
    !invoiceId ||
    typeof subscriptionId !== "string" ||
    !subscriptionId ||
    typeof customerId !== "string" ||
    !customerId ||
    !providerEventDate ||
    !periodStart ||
    !periodEnd ||
    periodEnd <= periodStart ||
    !/^[A-Z]{3}$/.test(data?.currency || "") ||
    totalMinor === null ||
    totalMinor <= 0 ||
    paidMinor === null ||
    remainingMinor === null ||
    totalMinor !== paidMinor + remainingMinor
  ) {
    return {
      synced: false,
      reason: "invalid_invoice_evidence",
    };
  }

  if (
    isPaid &&
    (
      data.status !== "paid" ||
      paidMinor !== totalMinor ||
      remainingMinor !== 0
    )
  ) {
    return {
      synced: false,
      reason: "invoice_not_fully_paid",
    };
  }

  if (
    isFailed &&
    (
      data.status !== "open" ||
      remainingMinor <= 0 ||
      paidMinor >= totalMinor
    )
  ) {
    return {
      synced: false,
      reason: "invoice_failure_evidence_invalid",
    };
  }

  const matches =
    await findBachsInvoiceSubscription(subscriptionId);

  if (matches.length === 0) {
    return {
      synced: false,
      retryable: true,
      reason: "subscription_not_linked_yet",
    };
  }

  if (matches.length !== 1) {
    return {
      synced: false,
      reason: "ambiguous_subscription_identity",
    };
  }

  const { role, subscription: locatedSubscription } = matches[0];

  const accountId = String(
    locatedSubscription[role] || ""
  ).toLowerCase();

  if (!/^[a-f\d]{24}$/i.test(accountId)) {
    return {
      synced: false,
      reason: "invalid_subscription_owner",
    };
  }

  return serialized(
    role,
    accountId,
    async ({
      Account,
      Subscription,
      Payment,
      state,
      session,
    }) => {
      const current = await Subscription.findOne({
        _id: locatedSubscription._id,
        [role]: accountId,
        provider: "bachs",
        providerSubscriptionId: subscriptionId,
      }).select("+introOfferRef").session(session);

      if (!current) {
        return {
          synced: false,
          retryable: true,
          reason: "subscription_changed_during_reconciliation",
        };
      }

      if (
        ["canceled", "expired"].includes(current.status) ||
        current.endedAt
      ) {
        return {
          synced: false,
          reason: "subscription_is_terminal",
        };
      }

      if (!["active", "past_due"].includes(current.status)) {
        return {
          synced: false,
          retryable: true,
          reason: "subscription_not_ready_for_invoice",
        };
      }

      if (
        !current.providerCustomerId ||
        current.providerCustomerId !== customerId ||
        !current.providerProductId
      ) {
        return {
          synced: false,
          reason: "invoice_subscription_identity_mismatch",
        };
      }

      if (!current.lastTxRef || !current.lastTransactionId) {
        return {
          synced: false,
          retryable: true,
          reason: "original_subscription_payment_not_linked",
        };
      }

      const payment = await Payment.findOne({
        [role]: accountId,
        provider: "bachs",
        plan: current.plan,
        txRef: current.lastTxRef,
        transactionId: String(current.lastTransactionId),
      }).session(session);

      if (!payment) {
        return {
          synced: false,
          retryable: true,
          reason: "original_subscription_payment_not_found",
        };
      }

      if (
        payment.status !== "successful" ||
        !linked(current, payment)
      ) {
        return {
          synced: false,
          reason: "original_subscription_payment_not_verified",
        };
      }

      const nativeOffer = current.introOfferRef && await IntroOfferAttempt.findOne({
        _id: current.introOfferRef, role, account: accountId, status: "redeemed",
        provider: "bachs", bachsTrialProductId: current.providerProductId,
      }).session(session);
      const expectedMinor = nativeOffer ? nativeOffer.consent.renewalMinor : amountInCents(payment.amount);
      if (
        payment.metadata?.providerProductId !==
          current.providerProductId ||
        payment.currency !== data.currency ||
        expectedMinor !== totalMinor
      ) {
        return {
          synced: false,
          reason: "invoice_product_or_price_mismatch",
        };
      }

      const previousEventDate = validProviderDate(
        current.providerEventCreatedAt
      );

      if (
        previousEventDate &&
        previousEventDate >= providerEventDate
      ) {
        return {
          synced: true,
          replayed: true,
          reason: "older_or_duplicate_invoice_event",
        };
      }

      const currentPeriodEnd = validProviderDate(
        current.currentPeriodEnd
      );

      if (
        currentPeriodEnd &&
        periodEnd < currentPeriodEnd
      ) {
        return {
          synced: true,
          replayed: true,
          reason: "invoice_period_is_stale",
        };
      }

      if (nativeOffer) {
        const reference = `BACHS-INVOICE-${invoiceId}`;
        if (await Payment.exists({ txRef: reference }).session(session)) {
          return { synced: true, replayed: true, reason: "invoice_already_paid" };
        }
        if (periodStart < currentPeriodEnd) {
          return { synced: true, replayed: true, reason: "invoice_period_already_covered" };
        }
        if (isPaid) {
          const [renewal] = await Payment.create([{
            [role]: accountId, provider: "bachs", type: "subscription_renewal",
            plan: nativeOffer.consent.renewalPlan, currency: data.currency, amount: totalMinor / 100,
            txRef: reference, transactionId: invoiceId, status: "successful",
            activationOutcome: "activated", paidAt: providerEventDate,
            metadata: { providerProductId: current.providerProductId, providerSubscriptionId: subscriptionId },
          }], { session });
          current.plan = nativeOffer.consent.renewalPlan;
          current.lastTxRef = renewal.txRef;
          current.lastTransactionId = renewal.transactionId;
          current.introExpiresAt = undefined;
          current.graceEndsAt = undefined;
          if (!nativeOffer.renewal.stoppedAt && !current.cancelAtPeriodEnd) nativeOffer.renewal.dueAt = periodEnd;
          await nativeOffer.save({ session });
          await Lifecycle.updateOne({ _id: state._id },
            { $set: { activePayment: renewal._id } }, { session });
        }
      }

      current.providerEventCreatedAt = providerEventDate;
      current.providerEventId = eventId;
      current.providerStatus = isPaid
        ? "active"
        : "past_due";

      if (isPaid) {
        current.status = "active";
        current.currentPeriodStart = periodStart;
        current.currentPeriodEnd = periodEnd;
      } else {
        current.status = "past_due";
      }

      await current.save({ session });

      const accountUpdate = isPaid
        ? {
            selectedPlan: current.plan,
            paymentStatus: "active",
            ...(role === "talent"
              ? { publicProfileEnabled: true }
              : { planExpiresAt: periodEnd }),
          }
        : {
            selectedPlan: current.plan,
            paymentStatus: "past_due",
            ...(role === "talent"
              ? { publicProfileEnabled: false }
              : {}),
          };

      await Account.updateOne(
        { _id: accountId },
        { $set: accountUpdate },
        { session }
      );

      return {
        synced: true,
        paid: isPaid,
        invoiceId,
        subscriptionId,
        reason: isPaid
          ? "renewal_recorded"
          : "renewal_payment_failed",
      };
    }
  );
}

export async function writeSubscriptionPeriod({ role, account, Account, Subscription, session, now, plan, provider, billing, introExpiresAt, introOfferRef, periodEnd }) {
  const end = introExpiresAt ?? periodEnd ?? new Date(now);
  if (!introExpiresAt && !periodEnd) end.setMonth(end.getMonth() + 1);
  const unset = { graceEndsAt: "" };
  if (!introExpiresAt) unset.introExpiresAt = "";
  if (!introOfferRef) unset.introOfferRef = "";
  if (role === "employer") Object.assign(unset, { accessPlan: "", accessPlanHistory: "", accessPlanGeneration: "" });
  else if (introExpiresAt) Object.assign(unset, { flutterwavePlanId: "", paymentPlanId: "" });
  if (provider === "no_charge") {
    Object.assign(unset, { lastTxRef: "", lastTransactionId: "" });
    if (role === "talent") Object.assign(unset, { flutterwavePlanId: "", flutterwaveCustomerEmail: "", paymentPlanId: "" });
  } else {
    unset.grantAttemptId = "";
  }
  const subscription = await Subscription.findOneAndUpdate({ [role]: account._id }, { $unset: unset, $set: {
    [role]: account._id, provider, plan, status: "active", currentPeriodStart: now, currentPeriodEnd: end,
    cancelAtPeriodEnd: false, canceledAt: null, endedAt: null, ...billing,
    ...(introExpiresAt ? { introExpiresAt } : {}),
    ...(introOfferRef ? { introOfferRef } : {}),
  } }, { new: true, upsert: true, runValidators: true, session });
  const tracking = { selectedPlan: plan, paymentStatus: "active" };
  if (role === "talent") {
    tracking.publicProfileEnabled = true;
    if (!account.username) {
      const name = account.fullName || `${account.firstName || ""} ${account.lastName || ""}`;
      tracking.username = await generateTalentUsername(name, { excludeId: account._id, session });
    }
  } else {
    Object.assign(tracking, { planExpiresAt: end, isTrial: false });
  }
  await Account.updateOne({ _id: account._id }, { $set: tracking }, { session });
  return subscription;
}

export async function activateNoChargeSubscription({ role, accountId, attemptId }) {
  return serialized(role, accountId, async ({ Account, Subscription, account, state, session, plans }) => {
    const attempt = await DiscountCheckoutAttempt.findOne({ _id: attemptId, role, account: accountId }).session(session).lean();
    if (!attempt) throw failure(404, "DISCOUNT_ATTEMPT_NOT_FOUND", "Discount checkout attempt not found.");
    if (attempt.status === "redeemed" && attempt.noChargeGrant) return { grant: attempt.noChargeGrant, replayed: true };
    if (attempt.status !== "held" || attempt.initialization !== undefined || attempt.upgrade || attempt.noChargeGrant ||
        attempt.redeemedAt || attempt.redemptionTransactionId || !plans.includes(attempt.plan) ||
        attempt.currency !== "USD" || !Number.isSafeInteger(attempt.originalMinor) || attempt.originalMinor <= 0 ||
        attempt.payableMinor !== 0 || attempt.discountMinor !== attempt.originalMinor) {
      throw failure(409, "DISCOUNT_NO_CHARGE_INVALID", "This reservation cannot activate a no-charge subscription.");
    }
    const pricing = calculateDiscount(attempt.originalMinor, attempt.currency, attempt.terms);
    if (pricing.payableMinor !== 0 || pricing.discountMinor !== attempt.discountMinor) {
      throw failure(409, "DISCOUNT_NO_CHARGE_INVALID", "The saved discount cannot cover the subscription.");
    }
    if (account.accountStatus !== "active" || !account.isVerified) {
      throw failure(403, "SUBSCRIPTION_CHECKOUT_DENIED", "An active account with confirmed email is required.");
    }
    await requireNewSubscriptionWithoutBilling({ role, accountId, account, state, session });
    const now = new Date();
    const subscription = await writeSubscriptionPeriod({
      role, account, Account, Subscription, session, now, plan: attempt.plan,
      provider: "no_charge", billing: { grantAttemptId: attemptId },
    });
    const grant = { subscription: subscription._id, startsAt: now, endsAt: subscription.currentPeriodEnd };
    const reason = await redeemHeldDiscount({ attempt, role, accountId, session,
      redemption: { noChargeGrant: grant, redeemedAt: now } });
    if (reason) throw failure(409, "DISCOUNT_NO_CHARGE_ACCOUNTING", "The discount reservation could not be redeemed.");
    await Lifecycle.updateOne({ _id: state._id }, { $set: { generation: generation(state) + 1 } }, { session });
    return { grant, replayed: false };
  });
}

export async function recordFailedSubscriptionPayment({ role, paymentId }) {
  // A late failure must never downgrade a successful/refunded payment or access.
  const adapter = adapterForRole(role);
  if (role === "employer") {
    const linkedPayment = await adapter.Payment.findById(paymentId).select("employer metadata").lean();
    if (linkedPayment?.metadata?.upgradeRequest) return serialized(role, linkedPayment.employer, async ({ Payment, session }) => {
      const payment = await Payment.findById(paymentId).session(session);
      if (["successful", "refunded"].includes(payment.status)) return;
      payment.status = "failed"; payment.failureReason = "Payment verification failed"; await payment.save({ session });
      const request = await Downgrade.findById(payment.metadata.upgradeRequest).session(session);
      if (request?.executionPolicy === "payment-upgrade-v1" && String(request.account) === String(payment.employer) && String(request.payment) === String(payment._id) && request.status === "awaiting_payment") {
        request.status = "failed"; request.outcome = "failed"; request.outcomeReason = "Payment verification failed"; await request.save({ session });
      }
    });
  }
  // A declined attempt on a discounted hosted session can still be retried
  // at the provider. Leave it pending for the discount reconciliation flow.
  await adapter.Payment.updateOne({ _id: paymentId, "metadata.discountCheckoutAttemptId": { $exists: false }, status: { $nin: ["successful", "refunded"] } },
    { $set: { status: "failed", failureReason: "Payment verification failed" } });
}

const audience = "admin-subscription-cancel";
const userCancellationAudience = "user-subscription-cancel";
export async function previewSubscriptionCancellation({ role, accountId, adminId }) {
  accountId = String(accountId).toLowerCase();
  const { Account, Subscription } = target(role, accountId);
  const account = await Account.findById(accountId).select("firstName lastName fullName companyName displayName email").lean();
  if (!account) throw failure(404, "SUBSCRIPTION_ACCOUNT_MISSING", "Account not found.");
  const subscription = await Subscription.findOne({ [role]: accountId, status: "active" }).sort({ currentPeriodStart: -1, createdAt: -1, _id: -1 }).lean();
  if (!subscription) throw failure(409, "SUBSCRIPTION_NOT_ACTIVE", "No active subscription is available to cancel.");
  const state = await Lifecycle.findById(key(role, accountId)).lean();
  const selection = fingerprint(subscription, state);
  return { subscription: { accountId, role, id: String(subscription._id), plan: subscription.plan,
    name: account.fullName || account.companyName || account.displayName || `${account.firstName || ""} ${account.lastName || ""}`.trim(), email: account.email || "" },
  previewToken: jwt.sign({ role, accountId, fingerprint: selection }, process.env.JWT_SECRET, { algorithm: "HS256", audience, subject: String(adminId), expiresIn: "10m" }) };
}

export async function previewOwnSubscriptionCancellation({
  role,
  accountId,
}) {
  accountId = String(accountId).toLowerCase();
  const { Account, Subscription } = target(role, accountId);

  const account = await Account.findById(accountId)
    .select("firstName lastName fullName companyName displayName email")
    .lean();

  if (!account) {
    throw failure(
      404,
      "SUBSCRIPTION_ACCOUNT_MISSING",
      "Account not found.",
    );
  }

  const statuses =
    role === "talent" ? ["active", "past_due"] : ["active"];

  const subscription = await Subscription.findOne({
    [role]: accountId,
    status: { $in: statuses },
  })
    .select("+introOfferRef")
    .sort({ currentPeriodStart: -1, createdAt: -1, _id: -1 })
    .lean();

  if (!subscription) {
    throw failure(
      409,
      "SUBSCRIPTION_NOT_ACTIVE",
      "No active subscription is available to cancel.",
    );
  }

  if (subscription.introOfferRef) {
    throw failure(409, "SUBSCRIPTION_INTRO_CANCELLATION_REQUIRED", "Use the stop-renewal action on your plan.");
  }
  const state = await Lifecycle.findById(key(role, accountId)).lean();
  const selection = fingerprint(subscription, state);

  return {
    subscription: {
      accountId,
      role,
      id: String(subscription._id),
      plan: subscription.plan,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
    },
    previewToken: jwt.sign(
      {
        role,
        accountId,
        fingerprint: selection,
      },
      process.env.JWT_SECRET,
      {
        algorithm: "HS256",
        audience: userCancellationAudience,
        subject: accountId,
        expiresIn: "10m",
      },
    ),
  };
}

export async function cancelOwnSubscription({
  role,
  accountId,
  previewToken,
  requestId,
}) {
  accountId = String(accountId).toLowerCase();
  target(role, accountId);

  if (
    typeof requestId !== "string" ||
    !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(
      requestId,
    )
  ) {
    throw failure(
      400,
      "SUBSCRIPTION_REQUEST_INVALID",
      "A valid request ID is required.",
    );
  }

  let selected;

  try {
    selected = jwt.verify(previewToken, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      audience: userCancellationAudience,
      subject: accountId,
    });
  } catch {
    throw failure(
      409,
      "SUBSCRIPTION_SELECTION_STALE",
      "Refresh the cancellation confirmation before continuing.",
    );
  }

  if (
    selected.role !== role ||
    selected.accountId !== accountId
  ) {
    throw failure(
      409,
      "SUBSCRIPTION_SELECTION_STALE",
      "The selected subscription changed. Refresh the confirmation.",
    );
  }

  const result = await serialized(role, accountId, async (context) => {
    const {
      Account,
      Payment,
      Subscription,
      account,
      state,
      session,
    } = context;

    // Idempotent retry: the same request cannot cancel a newer subscription.
    const previous = await Cancellation.findById(requestId)
      .session(session)
      .lean();

    if (previous) {
      if (
        previous.role !== role ||
        String(previous.account) !== accountId ||
        previous.actorType !== "user" ||
        String(previous.actorAccount || "") !== accountId ||
        previous.fingerprint !== selected.fingerprint
      ) {
        throw failure(
          409,
          "SUBSCRIPTION_REQUEST_CONFLICT",
          "This request ID belongs to a different cancellation.",
        );
      }

      const superseded =
        generation(state) !== previous.generation;

      return {
        success: true,
        status: "canceled",
        replayed: true,
        billingStatus: previous.bachsBilling?.status,
        superseded,
        message: "Subscription cancelled immediately.",
        ...(superseded
          ? {
            notice:
                "The selected subscription was already cancelled. A newer subscription state was left unchanged.",
          }
          : {}),
      };
    }

    const statuses =
      role === "talent" ? ["active", "past_due"] : ["active"];

    const subscription = await Subscription.findOne({
      [role]: accountId,
      status: { $in: statuses },
    })
      .select("+introOfferRef")
      .sort({ currentPeriodStart: -1, createdAt: -1, _id: -1 })
      .session(session)
      .lean();

    if (
      !subscription ||
      fingerprint(subscription, state) !== selected.fingerprint
    ) {
      throw failure(
        409,
        "SUBSCRIPTION_SELECTION_STALE",
        "The subscription changed. Refresh the cancellation confirmation.",
      );
    }

    if (subscription.introOfferRef) {
      throw failure(409, "SUBSCRIPTION_INTRO_CANCELLATION_REQUIRED", "Use the stop-renewal action on your plan.");
    }
    const now = new Date();
    let bachsBilling;
    if (subscription.provider === "bachs") {
      const payment = subscription.lastTxRef && subscription.lastTransactionId && await Payment.findOne({
        [role]: accountId, provider: "bachs", type: "subscription", status: "successful",
        txRef: subscription.lastTxRef, transactionId: subscription.lastTransactionId,
      }).session(session).lean();
      bachsBilling = { status: "pending", subscriptionId: subscription.providerSubscriptionId,
        customerId: subscription.providerCustomerId, productId: subscription.providerProductId,
        checkoutId: payment?.providerCheckoutId, payment: payment?._id };
    }

    await deactivate({
      ...context,
      role,
      subscription,
      now,
    });

    await Cancellation.create(
      [
        {
          _id: requestId,
          role,
          account: account._id,
          subscription: subscription._id,
          actorType: "user",
          actorAccount: account._id,
          fingerprint: selected.fingerprint,
          generation: generation(state) + 1,
          lastTxRef: subscription.lastTxRef,
          lastTransactionId: subscription.lastTransactionId,
          canceledAt: now,
          ...(bachsBilling && { bachsBilling }),
        },
      ],
      { session },
    );

    return {
      success: true,
      status: "canceled",
      replayed: false,
      billingStatus: bachsBilling?.status,
      canceledAt: now.toISOString(),
      message: "Subscription cancelled immediately.",
    };
  });
  if (result.billingStatus === "pending") {
    try { result.billingStatus = await reconcileStandardBachsCancellation(requestId) ?? "pending"; }
    catch { /* The committed cancellation remains pending for the worker. */ }
  }
  if (result.billingStatus && !result.superseded) result.message = result.billingStatus === "pending"
    ? "Your plan is Free. Bachs has not confirmed that recurring billing stopped yet."
    : result.billingStatus === "cancel_at_period_end"
      ? "Your plan is Free. Bachs confirmed your subscription will not renew."
      : "Your plan is Free. Bachs confirmed cancellation.";
  return result;
}

async function deactivate({
  role,
  Account,
  Subscription,
  account,
  subscription,
  state,
  session,
  now,
}) {
  const allowedStatuses =
    role === "talent" ? ["active", "past_due"] : ["active"];

  const updated = await Subscription.updateOne(
    {
      _id: subscription._id,
      [role]: account._id,
      status: { $in: allowedStatuses },
    },
    {
      $set: {
        status: "canceled",
        cancelAtPeriodEnd: false,
        canceledAt: now,
        endedAt: now,
      },
    },
    { session },
  );

  if (updated.matchedCount !== 1) {
    throw failure(
      409,
      "SUBSCRIPTION_SELECTION_STALE",
      "The active subscription changed.",
    );
  }

  const tracking = {
    selectedPlan: "free",
    paymentStatus: "cancelled",
    ...(role === "talent"
      ? { publicProfileEnabled: false }
      : { isTrial: false }),
  };

  await Account.updateOne(
    { _id: account._id },
    {
      $set: tracking,
      ...(role === "employer"
        ? { $unset: { planExpiresAt: "", trialEndsAt: "" } }
        : {}),
    },
    { session },
  );

  await Lifecycle.updateOne(
    { _id: state._id },
    {
      $set: {
        generation: generation(state) + 1,
        pendingPayment: null,
        activePayment: null,
      },
    },
    { session },
  );
}

// Shared access deactivation; does not contact providers or alter payment evidence.
export const deactivateSubscriptionAccess = deactivate;

export async function cancelSubscription({ role, accountId, adminId, previewToken, requestId }) {
  accountId = String(accountId).toLowerCase();
  target(role, accountId);
  if (typeof requestId !== "string" || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(requestId)) throw failure(400, "SUBSCRIPTION_REQUEST_INVALID", "A valid request ID is required.");
  let selected;
  try { selected = jwt.verify(previewToken, process.env.JWT_SECRET, { algorithms: ["HS256"], audience, subject: String(adminId) }); }
  catch { throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "Refresh the subscription confirmation before cancelling."); }
  if (selected.role !== role || selected.accountId !== accountId) throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "The selected account changed. Refresh the confirmation.");
  return serialized(role, accountId, async context => {
    const { Subscription, state, session } = context;
    const previous = await Cancellation.findById(requestId).session(session).lean();
    if (previous) {
      if (previous.role !== role || String(previous.account) !== accountId || String(previous.admin) !== String(adminId) || previous.fingerprint !== selected.fingerprint) throw failure(409, "SUBSCRIPTION_REQUEST_CONFLICT", "This request ID belongs to a different cancellation.");
      const superseded = generation(state) !== previous.generation;
      return { success: true, status: "canceled", replayed: true, superseded,
        message: "Application subscription cancelled.",
        ...(superseded ? { notice: "The selected subscription was already cancelled. A newer subscription state was left unchanged." } : {}) };
    }
    const subscription = await Subscription.findOne({ [role]: accountId, status: "active" }).session(session).lean();
    if (!subscription || fingerprint(subscription, state) !== selected.fingerprint) throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "The active subscription changed. Refresh the confirmation.");
    const now = new Date();
    await deactivate({ ...context, role, subscription, now });
    await Lifecycle.updateOne({ _id: state._id }, { $set: { adminCanceledAt: now } }, { session });
    await Cancellation.create([{ _id: requestId, role, account: accountId, subscription: subscription._id, admin: adminId, actorType: "admin", actorAccount: adminId,
      fingerprint: selected.fingerprint, generation: generation(state) + 1, lastTxRef: subscription.lastTxRef,
      lastTransactionId: subscription.lastTransactionId, canceledAt: now }], { session });
    return { success: true, status: "canceled", replayed: false, message: "Application subscription cancelled." };
  });
}

export async function applyProviderSubscriptionCancellation({ txRef, transactionId }) {
  // Email is not an ownership/activation identifier. Unlinked provider events
  // require reconciliation; never apply them to whichever account shares email.
  if (typeof txRef !== "string" || !txRef) return { applied: false, reason: "unlinked_provider_subscription" };
  const matches = [];
  for (const role of Object.keys(adapters)) {
    const payment = await adapters[role].Payment.findOne({ txRef, provider: { $in: ["flutterwave", null] }, ...(transactionId ? { transactionId: String(transactionId) } : {}) }).lean();
    if (payment) matches.push({ role, payment });
  }
  if (matches.length !== 1) return { applied: false, reason: "unmatched_or_ambiguous_provider_event" };
  const { role, payment } = matches[0];
  return serialized(role, payment[role], async context => {
    const subscription = await context.Subscription.findOne({ [role]: payment[role], status: "active" }).session(context.session).lean();
    if (!linked(subscription, payment)) return { applied: false, reason: "stale_provider_event" };
    await deactivate({ ...context, role, subscription, now: new Date() });
    return { applied: true };
  });
}

const lowerPlans = {
  talent: { public: ["free"] },
  employer: { platinum: ["silver", "bronze", "free"], silver: ["bronze", "free"], bronze: ["free"] },
};
const downgradeAudience = "admin-subscription-downgrade";
const downgradeId = (role, accountId, selection) => createHash("sha256").update(`${key(role, accountId)}:${selection}`).digest("hex");
const downgradeDto = record => record ? { id: String(record._id), fromPlan: record.fromPlan, toPlan: record.toPlan,
  status: record.status, requestedAt: new Date(record.requestedAt).toISOString() } : null;

async function downgradeEvidence(role, accountId, session = null) {
  const evidence = await loadSubscriptionEvidence({ role, accountId, session });
  if (!evidence.account) throw failure(404, "SUBSCRIPTION_ACCOUNT_MISSING", "Account not found.");
  if (!subscriptionStatusFromEvidence(evidence, { role }).paidEligible) throw failure(409, "SUBSCRIPTION_NOT_ACTIVE", "An active paid subscription is required to request a downgrade.");
  return evidence.subscription;
}

export async function previewSubscriptionDowngrade({ role, accountId, adminId }) {
  accountId = String(accountId).toLowerCase();
  const { Account } = target(role, accountId);
  const subscription = await downgradeEvidence(role, accountId);
  const account = await Account.findById(accountId).select("firstName lastName fullName companyName displayName email").lean();
  if (!account) throw failure(404, "SUBSCRIPTION_ACCOUNT_MISSING", "Account not found.");
  const state = await Lifecycle.findById(key(role, accountId)).lean(), selection = fingerprint(subscription, state);
  const pending = await Downgrade.findById(downgradeId(role, accountId, selection)).lean();
  return { subscription: { accountId, role, id: String(subscription._id), plan: subscription.plan,
    name: account.fullName || account.companyName || account.displayName || `${account.firstName || ""} ${account.lastName || ""}`.trim(), email: account.email || "" },
  lowerPlans: lowerPlans[role][subscription.plan] || [], pending: downgradeDto(pending),
  previewToken: jwt.sign({ role, accountId, fingerprint: selection }, process.env.JWT_SECRET,
    { algorithm: "HS256", audience: downgradeAudience, subject: String(adminId), expiresIn: "10m" }) };
}

export async function recordSubscriptionDowngrade({ role, accountId, adminId, previewToken, toPlan }) {
  accountId = String(accountId).toLowerCase(); target(role, accountId);
  let selected;
  try { selected = jwt.verify(previewToken, process.env.JWT_SECRET, { algorithms: ["HS256"], audience: downgradeAudience, subject: String(adminId) }); }
  catch { throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "Refresh the downgrade confirmation before continuing."); }
  if (selected.role !== role || selected.accountId !== accountId) throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "The selected account changed. Refresh the confirmation.");
  return serialized(role, accountId, async ({ state, session }) => {
    const subscription = await downgradeEvidence(role, accountId, session);
    const selection = fingerprint(subscription, state);
    if (selection !== selected.fingerprint) throw failure(409, "SUBSCRIPTION_SELECTION_STALE", "The active subscription changed. Refresh the confirmation.");
    if (typeof toPlan !== "string" || !lowerPlans[role][subscription.plan]?.includes(toPlan)) throw failure(400, "SUBSCRIPTION_DOWNGRADE_INVALID", "Select a lower plan for this subscription.");
    const id = downgradeId(role, accountId, selection), previous = await Downgrade.findById(id).session(session).lean();
    if (previous) {
      if (previous.toPlan !== toPlan) throw failure(409, "SUBSCRIPTION_DOWNGRADE_PENDING", "A different downgrade request is already pending for this activation.");
      return { success: true, replayed: true, request: downgradeDto(previous), message: "Downgrade request saved." };
    }
    // Internal V2 history shares this activation lock with the legacy writer.
    if (await Downgrade.exists({ role, account: accountId, requestVersion: 2,
      activationFingerprint: selection, status: { $in: ["pending", "awaiting_payment", "scheduled"] } }).session(session)) {
      throw failure(409, "SUBSCRIPTION_DOWNGRADE_PENDING", "A plan-change request is already pending for this activation.");
    }
    const [record] = await Downgrade.create([{ _id: id, role, account: accountId, subscription: subscription._id,
      generation: generation(state), activationFingerprint: selection, lastTxRef: subscription.lastTxRef,
      lastTransactionId: subscription.lastTransactionId, fromPlan: subscription.plan, toPlan,
      requestedBy: adminId, requestedAt: new Date(), status: "pending" }], { session });
    return { success: true, replayed: false, request: downgradeDto(record), message: "Downgrade request saved." };
  });
}

// Read only: older activations' requests must not describe a newer subscription.
export async function currentPendingDowngrade({ role, accountId, subscription }) {
  target(role, accountId);
  if (!subscription || subscription.status !== "active") return null;
  const state = await Lifecycle.findById(key(role, accountId)).select("generation").lean();
  const selection = fingerprint(subscription, state);
  const record = await Downgrade.findOne({ _id: downgradeId(role, accountId, selection), status: "pending" })
    .select("fromPlan toPlan status requestedAt").lean();
  return downgradeDto(record);
}
