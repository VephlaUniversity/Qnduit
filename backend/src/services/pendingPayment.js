import { DiscountCheckoutAttempt } from "../models/DiscountCheckoutAttempt.js";
import { getBachsSubscription } from "../utils/bachs.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionCharge, SubscriptionDowngrade, SubscriptionLifecycle } from "../models/SubscriptionLifecycle.js";
import { activateVerifiedSubscription, findUnresolvedSubscriptionPayment, hasUnresolvedSubscriptionPayment, withSubscriptionLifecycleTransaction } from "./subscriptionLifecycle.js";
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
const description = payment => payment ? { provider: payment.provider, plan: payment.plan } : {};

export async function pendingPaymentStatus(user) {
  return withSubscriptionLifecycleTransaction(user.role, user._id, async context => {
    const scope = target(user, context);
    const payment = await findUnresolvedSubscriptionPayment(scope);
    if (payment) return { unresolved: true, ...description(payment) };
    const upgrade = await pendingNativeUpgrade(user.role, user._id, context.session);
    return upgrade ? { unresolved: true, provider: "bachs", plan: upgrade.toPlan }
      : { unresolved: await hasUnresolvedSubscriptionPayment(scope) };
  });
}

export async function closePendingPayment({ role, accountId, payment }) {
  return withSubscriptionLifecycleTransaction(role, accountId, async ({ Payment, state, session }) => {
    const saved = await Payment.findOne({ _id: payment._id, [role]: accountId, txRef: payment.txRef,
      provider: payment.provider, providerCheckoutId: payment.providerCheckoutId ?? null }).session(session);
    if (saved?.metadata?.collectionClosed) return true;
    if (!saved || !["pending", "failed"].includes(saved.status) || saved.transactionId || saved.paidAt ||
        await SubscriptionCharge.exists({ txRef: saved.txRef }).session(session)) return false;
    await Payment.updateOne({ _id: saved._id }, { $set: {
      status: "failed", failureReason: "provider_checkout_closed", "metadata.collectionClosed": true,
    } }, { session });
    if (saved.metadata?.upgradeRequest) await SubscriptionDowngrade.updateOne({
      _id: saved.metadata.upgradeRequest, payment: saved._id, status: "awaiting_payment",
    }, { $set: { status: "failed", outcome: "failed", outcomeReason: "provider_checkout_closed" } }, { session });
    if (saved.type === "subscription_intro") await IntroOfferAttempt.updateOne({
      _id: saved.txRef, role, account: accountId, payment: saved._id, status: { $in: ["ready", "initializing", "unconfirmed"] },
    }, { $set: { status: "rejected", returnState: "cancelled" } }, { session });
    await SubscriptionLifecycle.updateOne({ _id: state._id, pendingPayment: saved._id },
      { $unset: { pendingPayment: 1 } }, { session });
    return true;
  }, { allowMissingAccount: true });
}

export async function refreshPendingPayment(user, merchant) {
  const { role, _id: accountId } = user;
  const observed = await withSubscriptionLifecycleTransaction(role, accountId, async context => {
    const scope = target(user, context);
    const payment = await findUnresolvedSubscriptionPayment(scope);
    if (payment) return { payment, unresolved: true };
    const upgrade = await pendingNativeUpgrade(role, accountId, context.session);
    return { upgrade, unresolved: Boolean(upgrade) || await hasUnresolvedSubscriptionPayment(scope) };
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
  if (!payment) return { status: observed.unresolved ? "unconfirmed" : "none", unresolved: observed.unresolved };
  const saved = description(payment);
  const response = (status, extra = {}) => ({ ...saved, status, unresolved: true, ...extra });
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

    if (payment.provider === "bachs" && intro) {
      const result = await reconcileBachsIntroCheckout({ txRef: payment.txRef, merchant });
      if (result?.state === "redeemed") return settled("successful");
      if (result?.state === "rejected") return settled("closed");
      if (["reconciliation", "declined"].includes(result?.state)) return response("unconfirmed");
    }
    const checkoutUrl = discount?.initialization?.checkoutUrl ?? intro?.checkoutUrl ?? payment.metadata?.checkoutUrl;
    const result = payment.provider === "bachs"
      ? await readBachsPendingPayment(payment, checkoutUrl)
      : await readFlutterwavePendingPayment({
        txRef: payment.txRef, checkoutUrl,
        expiresAt: discount?.initialization?.providerExpiresAt ?? payment.metadata?.checkoutExpiresAt,
        cardOnly: discount?.initialization?.cardOnly ?? payment.metadata?.checkoutCardOnly,
      });
    if (result.status === "unconfirmed" && discount?.initialization?.state === "rejected") {
      await releaseDiscountReservation(user, discount._id);
      return settled("closed");
    }
    if (result.status === "closed") {
      if (payment.metadata?.introRenewalRef) return response("unconfirmed");
      if (discount) await releaseDiscountReservation(user, discount._id);
      else if (!await closePendingPayment({ role, accountId, payment })) return settled("unconfirmed");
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
      return settled(activation.activated ? "successful" : "unconfirmed");
    }
    if (result.status === "open") {
      return withSubscriptionLifecycleTransaction(role, accountId, async ({ Payment, state, session }) => {
        const current = await Payment.findById(payment._id).session(session).lean();
        if (current?.status === "successful" && current.activationOutcome === "activated") return { status: "successful", unresolved: false };
        if (current?.metadata?.collectionClosed) return { status: "closed", unresolved: await hasUnresolvedSubscriptionPayment({
          role, accountId, Payment, state, session,
        }) };
        if (!current || !["pending", "failed"].includes(current.status) ||
            String(state.pendingPayment) !== String(payment._id)) return response("unconfirmed");
        return response("open", { checkoutUrl: result.checkoutUrl, amount: payment.amount, currency: payment.currency });
      });
    }
    return response(result.status);
  } catch (error) {
    if (error.code === "DISCOUNT_RELEASE_NOT_TERMINAL") return response("unconfirmed");
    if (error.code === "DISCOUNT_RELEASE_SUCCESSFUL") return settled("unconfirmed");
    return response("unavailable");
  }
}
