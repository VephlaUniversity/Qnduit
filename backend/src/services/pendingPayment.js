import { recoveryWindow, switchable } from "./checkoutSwitch.js";
import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";
import { TALENT_PLANS } from "../config/talentPlans.js";
import { randomUUID } from "node:crypto";
import { DiscountCheckoutAttempt } from "../models/DiscountCheckoutAttempt.js";
import { getBachsSubscription } from "../utils/bachs.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionCharge, SubscriptionDowngrade } from "../models/SubscriptionLifecycle.js";
import { activateVerifiedSubscription, reconcileEmployerBachsIdentity, releaseClosedCheckout, findUnresolvedSubscriptionPayment, hasUnresolvedSubscriptionPayment, withSubscriptionLifecycleTransaction } from "./subscriptionLifecycle.js";
import { releaseDiscountReservation } from "./discountRelease.js";
import { activateVerifiedIntro, reconcileBachsIntroCheckout } from "./introOffer.js";
import { settleVerifiedIntroRenewal } from "./introRenewal.js";
import { introMerchantFor } from "./introProviders.js";
import { readBachsPendingPayment, readFlutterwavePendingPayment } from "./pendingPaymentGateway.js";

const target = (user, context) => ({ ...context, role: user.role, accountId: user._id });
async function pendingNativeUpgrade(role, accountId, session) {
  if (role !== "employer") return null;
  return SubscriptionDowngrade.findOne({
    role, account: accountId, status: "awaiting_payment", "providerUpgrade.subscriptionId": { $exists: true },
  }).select("toPlan providerUpgrade").session(session).lean();
}
const description = (payment, intro) => ({
  provider: payment.provider, plan: payment.plan, amount: payment.amount, currency: payment.currency,
  intro: payment.type === "subscription_intro", renewalPlan: intro?.consent?.renewalPlan,
});

// After a winner commits there may be no selected checkout. Keep earlier
// sessions observable for late settlement, without offering to resume them.
async function observablePayment(scope) {
  return await findUnresolvedSubscriptionPayment(scope) ?? scope.Payment.findOne({
    [scope.role]: scope.accountId, provider: "bachs", "metadata.replacedBy": { $exists: true },
    "metadata.collectionClosed": { $ne: true }, status: { $in: ["pending", "failed"] },
    providerCheckoutId: { $type: "string" },
  }).sort({ "metadata.lastProbeAt": 1 }).session(scope.session).lean();
}

export async function pendingPaymentStatus(user) {
  return withSubscriptionLifecycleTransaction(user.role, user._id, async context => {
    const scope = target(user, context);
    const payment = await observablePayment(scope);
    if (payment) {
      // Keep siblings available to webhook and explicit status reconciliation,
      // but never invite another payment once this chain has granted access.
      if (!context.state.pendingPayment && payment.metadata?.retryRoot && await context.Payment.exists({
        [user.role]: user._id, "metadata.retryRoot": payment.metadata.retryRoot, activationOutcome: "activated",
      }).session(context.session)) return { unresolved: false };
      const intro = payment.type === "subscription_intro" && await IntroOfferAttempt.findOne({
        _id: payment.txRef, payment: payment._id, role: user.role, account: user._id,
      }).select("consent.renewalPlan").session(context.session).lean();
      const selected = String(context.state.pendingPayment) === String(payment._id);
      const recovery = selected ? await recoveryWindow(payment, scope) : {};
      return { unresolved: true, canSwitch: Boolean(switchable(payment) && !payment.metadata?.switchedTo),
        recoveryAt: recovery.recoveryAt, ...description(payment, intro),
        checkRef: selected && payment.provider === "bachs" && payment.providerCheckoutId ? payment.txRef : undefined };
    }
    const upgrade = await pendingNativeUpgrade(user.role, user._id, context.session);
    const savedSelection = Boolean(context.state.checkoutSwitch && context.state.checkoutSwitch.generation === context.state.generation);
    return upgrade ? { unresolved: true, provider: "bachs", plan: upgrade.toPlan }
      : { unresolved: savedSelection || await hasUnresolvedSubscriptionPayment(scope), canSwitch: savedSelection };
  });
}

export async function closePendingPayment({ role, accountId, payment, outcome }) {
  return withSubscriptionLifecycleTransaction(role, accountId, async ({ Payment, state, session }) => {
    const saved = await Payment.findOne({ _id: payment._id, [role]: accountId, txRef: payment.txRef,
      provider: payment.provider, providerCheckoutId: payment.providerCheckoutId ?? null }).session(session);
    if (saved?.metadata?.collectionClosed) return true;
    if (!saved || !["pending", "failed"].includes(saved.status) || saved.transactionId || saved.paidAt ||
        await SubscriptionCharge.exists({ txRef: saved.txRef }).session(session)) return false;
    await Payment.updateOne({ _id: saved._id }, { $set: {
      status: "failed", failureReason: outcome ?? "provider_checkout_closed", "metadata.collectionClosed": true,
    } }, { session });
    if (saved.metadata?.upgradeRequest) await SubscriptionDowngrade.updateOne({
      _id: saved.metadata.upgradeRequest, payment: saved._id, status: "awaiting_payment",
    }, { $set: { status: "failed", outcome: "failed", outcomeReason: "provider_checkout_closed" } }, { session });
    if (saved.type === "subscription_intro") await IntroOfferAttempt.updateOne({
      _id: saved.txRef, role, account: accountId, payment: saved._id, status: { $in: ["ready", "initializing", "unconfirmed"] },
    }, { $set: { status: "rejected", returnState: ["cancelled", "canceled"].includes(outcome) ? "cancelled" : "declined" } }, { session });
    await releaseClosedCheckout({ role, accountId, Payment, state, session }, saved._id);
    return true;
  }, { allowMissingAccount: true });
}

// A declined charge is evidence about a collection, not session closure.
// Record it even when checking an older attempt without granting a retry.
export async function recordFailedCollection(role, payment, chargeId) {
  const Payment = role === "talent" ? TalentPayment : EmployerPayment;
  await Payment.updateOne({ _id: payment._id, provider: "bachs", providerCheckoutId: payment.providerCheckoutId,
    status: { $in: ["pending", "failed"] }, "metadata.collectionClosed": { $ne: true },
    transactionId: null, "metadata.failedChargeId": { $ne: chargeId } }, { $set: {
    status: "failed", failureReason: "failed", "metadata.failedChargeId": chargeId,
  } });
}

export async function refreshPendingPayment(user, merchant, { identityOnly = false } = {}) {
  if (identityOnly) return { identityRecovered: user.role === "employer" && await reconcileEmployerBachsIdentity(user._id) };
  let result = await checkPayment(user, merchant);
  if (result.status === "closed" && result.unresolved) result = await checkPayment(user, merchant);
  const { payment, ...response } = result;
  if (user.role === "employer" && !response.unresolved && ["none", "closed"].includes(response.status)) {
    if (await reconcileEmployerBachsIdentity(user._id)) return { ...response, identityRecovered: true };
  }
  if (!payment || payment.provider !== "bachs" || !["subscription", "subscription_intro"].includes(payment.type) ||
      payment.metadata?.discountCheckoutAttemptId || payment.metadata?.upgradeRequest || payment.metadata?.introRenewalRef ||
      !["open", "unconfirmed", "processing", "unavailable"].includes(result.status)) return response;
  return withSubscriptionLifecycleTransaction(user.role, user._id, async ({ Payment, state, session, account }) => {
    if (String(state.pendingPayment) !== String(payment._id)) return { status: "unconfirmed", unresolved: true };
    const current = await Payment.findOne({ _id: payment._id, activationGeneration: state.generation,
      status: { $in: ["pending", "failed"] }, "metadata.collectionClosed": { $ne: true } }).session(session);
    if (!current || current.metadata?.launchingUntil > new Date()) return response;
    const recovery = await recoveryWindow(current, { Payment, role: user.role, accountId: user._id, session });
    const availability = { ...response, recoveryAt: recovery.recoveryAt, canReplace: Boolean(recovery.canReplace && account?.isVerified && account.accountStatus === "active") };
    if (!recovery.canReplace || !account?.isVerified || account.accountStatus !== "active") return availability;
    const intro = current.type === "subscription_intro";
    const attempt = intro && await IntroOfferAttempt.findOne({ payment: current._id,
      status: { $in: ["initializing", "ready", "unconfirmed"] } }).session(session);
    if (intro && !attempt) return availability;
    const retryRef = current.metadata?.retryRef ?? randomUUID();
    if (!current.metadata?.retryRef) await Payment.updateOne({ _id: current._id },
      { $set: { "metadata.retryRef": retryRef } }, { session });
    return { ...availability, retryRef, intro, role: user.role, renewalPlan: attempt?.consent?.renewalPlan, renewalMinor: attempt?.consent?.renewalMinor,
      replacementMinor: !intro && user.role === "talent" ? Math.round(TALENT_PLANS.public.amount * 100) : undefined,
      amount: current.amount, currency: current.currency };
  });
}

// No retry permission is issued on subscribe. Recheck the selected payment
// under the creation lock after the provider request completes.
export async function checkExisting({ role, accountId, type, plan, merchant }) {
  const result = await checkPayment({ role, _id: accountId }, merchant, { type, plan });
  return result.status === "open" && result.checkoutUrl ? result : null;
}

async function checkPayment(user, merchant, expected) {
  const { role, _id: accountId } = user;
  const observed = await withSubscriptionLifecycleTransaction(role, accountId, async context => {
    const scope = target(user, context);
    const payment = await observablePayment(scope);
    if (expected && (payment?.provider !== "bachs" || payment.type !== expected.type || payment.plan !== expected.plan ||
        payment.metadata?.discountCheckoutAttemptId || payment.metadata?.upgradeRequest || payment.metadata?.introRenewalRef ||
        String(context.state.pendingPayment) !== String(payment._id))) return {};
    if (payment) {
      // Recheck a replaced session too. Rotate through older siblings on
      // repeated refreshes to bound provider calls for long retry chains.
      const prior = payment.provider === "bachs" && await context.Payment.findOneAndUpdate({
        _id: { $ne: payment._id }, [role]: accountId, provider: "bachs",
        $or: [
          { "metadata.switchedTo": { $exists: true } },
          ...(payment.metadata?.retryRoot ? [{ "metadata.retryRoot": payment.metadata.retryRoot }] : []),
        ],
        "metadata.replacedBy": { $exists: true }, "metadata.collectionClosed": { $ne: true },
        providerCheckoutId: { $type: "string" }, status: { $in: ["pending", "failed"] },
      }, { $set: { "metadata.lastProbeAt": new Date() } },
      { sort: { "metadata.lastProbeAt": 1, createdAt: 1 }, session: context.session }).lean();
      return { payment, prior, unresolved: true };
    }
    const upgrade = await pendingNativeUpgrade(role, accountId, context.session);
    return { upgrade, canSwitch: Boolean(context.state.checkoutSwitch && context.state.checkoutSwitch.generation === context.state.generation), unresolved: Boolean(upgrade) || await hasUnresolvedSubscriptionPayment(scope) };
  });
  const { payment, upgrade } = observed;
  if (upgrade) {
    const context = { unresolved: true, provider: "bachs", plan: upgrade.toPlan };
    try {
      const { subscriptionId, customerId } = upgrade.providerUpgrade;
      const subscription = await getBachsSubscription(subscriptionId);
      const linked = subscription?.id === subscriptionId && subscription.customer?.customer_id === customerId;
      const current = await pendingPaymentStatus(user);
      return current.unresolved ? { ...context, status: linked ? "processing" : "unconfirmed" }
        : { ...current, status: "none" };
    } catch {
      return { ...context, status: "unavailable" };
    }
  }
  if (!payment) return { canSwitch: observed.canSwitch, status: observed.unresolved || observed.canSwitch ? "unconfirmed" : "none", unresolved: observed.unresolved || observed.canSwitch };
  if (payment.activationOutcome === "duplicate_checkout") {
    return { status: "duplicate", unresolved: true };
  }
  const [earlier, latest] = await Promise.all([
    observed.prior && verifyCheckout(user, merchant, observed.prior),
    verifyCheckout(user, merchant, payment),
  ]);
  if (earlier?.status === "duplicate" || latest.status === "duplicate") {
    return { ...await pendingPaymentStatus(user), status: "duplicate" };
  }
  if (earlier?.status === "successful" || latest.status === "successful") {
    return { ...await pendingPaymentStatus(user), status: "successful" };
  }
  return latest;
}

export async function verifyRetryCheckout(user, merchant, retryRef) {
  const rows = typeof retryRef === "string" && retryRef ? await withSubscriptionLifecycleTransaction(user.role, user._id, async context => {
    const payment = await context.Payment.findOne({ _id: context.state.pendingPayment,
      "metadata.retryRef": retryRef }).session(context.session).lean();
    if (!payment || !(await recoveryWindow(payment, target(user, context))).canReplace) return [];
    if (!payment.metadata?.retryRoot) return [payment];
    return context.Payment.find({ [user.role]: user._id, "metadata.retryRoot": payment.metadata.retryRoot,
      "metadata.collectionClosed": { $ne: true }, status: { $in: ["pending", "failed"] },
    }).session(context.session).lean();
  }) : [];
  const results = await Promise.all(rows.map(row => verifyCheckout(user, merchant, row)));
  if (!rows.length || results.some(result => ["successful", "duplicate"].includes(result.status))) {
    throw Object.assign(new Error("Refresh payment status before continuing."), { status: 409, code: "SUBSCRIPTION_CHECKOUT_STALE" });
  }
}

export async function confirmPendingCheckoutInitialization(user, payment, intro) {
  const inherited = payment.metadata?.recoveryStartedAt ||
    (payment.metadata?.retryRoot && payment.metadata.retryRoot !== payment.txRef);
  if (!inherited || payment.metadata?.checkoutInitialized ||
      (payment.type === "subscription_intro" && (!intro || (intro.bachsIntroFeeProductId && !intro.checkoutQuote)))) return;
  await withSubscriptionLifecycleTransaction(user.role, user._id, async ({ Payment, state, session }) => {
    if (String(state.pendingPayment) !== String(payment._id)) return;
    await Payment.updateOne({ _id: payment._id, provider: "bachs", providerCheckoutId: payment.providerCheckoutId,
      activationGeneration: state.generation, status: { $in: ["pending", "failed"] },
      "metadata.collectionClosed": { $ne: true }, "metadata.checkoutInitialized": { $ne: true },
    }, { $set: { "metadata.checkoutInitialized": true }, $unset: { "metadata.retryRef": 1 } }, { session });
  });
}

export async function verifyCheckout(user, merchant, payment) {
  const { role, _id: accountId } = user;
  let saved = description(payment);
  const response = (status, extra = {}) => ({ ...saved, canSwitch: Boolean(switchable(payment) && !payment.metadata?.switchedTo), payment, status, unresolved: true, ...extra });
  const settled = async status => ({ ...await pendingPaymentStatus(user), status });
  try {
    const renewals = introMerchantFor(merchant, payment.provider)?.renewals;
    const settleRenewal = transaction => settleVerifiedIntroRenewal({
      role, paymentId: payment._id, offerRef: payment.metadata.introRenewalRef, transaction, gateway: renewals,
    });
    if (payment.metadata?.introRenewalRef && payment.provider === "bachs") {
      if (!renewals?.lookup) return response("unavailable");
      const transaction = await renewals.lookup(payment.txRef, { providerChargeId: payment.metadata.providerChargeId });
      if (!transaction) return response("unconfirmed");
      const activation = await settleRenewal(transaction);
      return settled(activation.activated ? "successful" : "unconfirmed");
    }
    const discount = payment.metadata?.discountCheckoutAttemptId &&
      await DiscountCheckoutAttempt.findOne({ _id: payment.metadata.discountCheckoutAttemptId,
        role, account: accountId, "initialization.payment": payment._id }).lean();
    const intro = payment.type === "subscription_intro" && await IntroOfferAttempt.findOne({
      _id: payment.txRef, role, account: accountId, payment: payment._id,
    }).select("+checkoutUrl").lean();

    if (intro) saved = description(payment, intro);
    if (payment.provider === "bachs" && intro) {
      const result = await reconcileBachsIntroCheckout({ txRef: payment.txRef, merchant });
      if (result?.state === "redeemed") return settled("successful");
      if (result?.state === "rejected") return settled("closed");
      if (result?.state === "declined") {
        if (result.chargeId) await recordFailedCollection(role, payment, result.chargeId);
        return response("unconfirmed");
      }
      if (result?.state === "reconciliation") {
        const duplicate = await IntroOfferAttempt.exists({ _id: payment.txRef, outcome: "duplicate_checkout" });
        return response(duplicate ? "duplicate" : "unconfirmed");
      }
    }
    const checkoutUrl = discount?.initialization?.checkoutUrl ?? intro?.checkoutUrl ?? payment.metadata?.checkoutUrl;
    const result = payment.provider === "bachs"
      ? await readBachsPendingPayment(payment, checkoutUrl, { expectedCustomer: intro?.providerCustomerId ?? intro?.sharedCustomerId })
      : await readFlutterwavePendingPayment({
        txRef: payment.txRef, checkoutUrl,
        expiresAt: discount?.initialization?.providerExpiresAt ?? payment.metadata?.checkoutExpiresAt,
        cardOnly: discount?.initialization?.cardOnly ?? payment.metadata?.checkoutCardOnly,
      });
    if (result.initialized) await confirmPendingCheckoutInitialization(user, payment, intro);
    if (result.failedCharge && !discount && !payment.metadata?.upgradeRequest && !payment.metadata?.introRenewalRef) {
      await recordFailedCollection(role, payment, result.failedCharge);
    }
    if (result.status === "unconfirmed" && discount?.initialization?.state === "rejected") {
      await releaseDiscountReservation(user, discount._id);
      return settled("closed");
    }
    if (result.status === "closed") {
      if (payment.metadata?.introRenewalRef) return response("unconfirmed");
      if (discount) await releaseDiscountReservation(user, discount._id);
      else if (!await closePendingPayment({ role, accountId, payment, outcome: result.outcome })) return settled("unconfirmed");
      return settled("closed");
    }
    if (result.status === "successful") {
      const transaction = result.transaction;
      if (payment.metadata?.introRenewalRef) {
        const activation = await settleRenewal(transaction);
        return settled(activation.activated ? "successful" : "unconfirmed");
      }
      // Native Bachs Intro requires its own saved-card and subscription proof.
      if (intro && payment.provider === "bachs") return response("processing");
      const activation = intro
        ? await activateVerifiedIntro({ role, paymentId: payment._id, txRef: payment.txRef, transaction, merchant })
        : await activateVerifiedSubscription({ role, paymentId: payment._id, transaction });
      if (activation.reason === "duplicate_checkout") return settled("duplicate");
      return settled(activation.activated ? "successful" : "unconfirmed");
    }
    if (result.status === "open") {
      // Never expose a mixed cart that failed the pre-redirect quote checks.
      if (intro?.bachsIntroFeeProductId && !intro.checkoutQuote) return response("unconfirmed");
      return withSubscriptionLifecycleTransaction(role, accountId, async ({ Payment, state, session }) => {
        const current = await Payment.findById(payment._id).session(session).lean();
        if (current?.status === "successful" && current.activationOutcome === "activated") return { status: "successful", unresolved: false };
        if (current?.metadata?.collectionClosed) return { status: "closed", unresolved: await hasUnresolvedSubscriptionPayment({
          role, accountId, Payment, state, session,
        }) };
        if (!current || !["pending", "failed"].includes(current.status) ||
            String(state.pendingPayment) !== String(payment._id)) return response("unconfirmed");
        if (payment.provider === "bachs" && !(Date.parse(result.expiresAt) > Date.now())) return response("unconfirmed");
        return response("open", { resumeRef: payment.txRef, checkoutUrl: result.checkoutUrl, expiresAt: result.expiresAt });
      });
    }
    return response(result.status);
  } catch (error) {
    if (error.code === "DISCOUNT_RELEASE_NOT_TERMINAL") return response("unconfirmed");
    if (error.code === "DISCOUNT_RELEASE_SUCCESSFUL") return settled("unconfirmed");
    return response("unavailable");
  }
}
