import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionCancellation, SubscriptionDowngrade } from "../models/SubscriptionLifecycle.js";
import { readBachsPendingPayment } from "./pendingPaymentGateway.js";
import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";
import TalentSubscription from "../models/TalentSubscription.js";
import EmployerSubscription from "../models/EmployerSubscription.js";
import { cancelBachsTrialSubscription, findBachsSubscriptionsForCheckout, getBachsCheckoutSession, getBachsSubscription } from "../utils/bachs.js";

// This durable flag is committed with the losing payment. Never infer that
// billing stopped from a DELETE response or from local subscription state.
export async function reconcileDuplicateBilling(role, paymentId) {
  if (!["talent", "employer"].includes(role)) throw Error("Unknown billing role");
  const Payment = role === "talent" ? TalentPayment : EmployerPayment;
  const filter = { _id: paymentId, provider: "bachs", status: "successful", activationOutcome: "duplicate_checkout", "metadata.duplicateBilling": "pending" };
  const payment = await Payment.findOne(filter).lean();
  if (!payment) return;
  try {
    const root = payment.metadata?.retryRoot;
    if ((!root && !payment.metadata?.switchedTo) || !payment[role]) throw Error("missing retry ownership");
    const winners = payment.metadata?.switchedTo ? await Payment.find({ [role]: payment[role], provider: "bachs",
      txRef: payment.metadata.switchedTo, "metadata.switchSources": String(payment._id) }).limit(2).lean() : await Payment.find({ [role]: payment[role], provider: "bachs", type: payment.type,
      plan: payment.plan, status: "successful", activationOutcome: "activated", "metadata.retryRoot": root,
    }).limit(2).lean();
    const checkoutId = payment.providerCheckoutId;
    if (winners.length !== 1 || (!payment.metadata?.switchedTo && !winners[0].providerCheckoutId) || winners[0].providerCheckoutId === checkoutId ||
        winners[0].txRef === payment.txRef) throw Error("missing distinct winner");
    if (!checkoutId) throw Error("missing checkout");
    const checkout = await getBachsCheckoutSession(checkoutId);
    const customer = checkout.customer?.customer_id ?? checkout.customer?.id;
    if (!customer || checkout.checkout_id !== checkoutId || checkout.reference !== payment.txRef ||
        checkout.status !== "completed") throw Error("unverified duplicate checkout");
    let id = payment.metadata.bachsSubscriptionId ?? checkout.subscription?.subscription_id ?? checkout.subscription?.id;
    if (!id) {
      const matches = await findBachsSubscriptionsForCheckout(customer, checkoutId);
      if (matches.length !== 1) throw Error("subscription lookup ambiguous");
      id = matches[0].subscription_id ?? matches[0].id;
    }
    const belongs = sub => (sub?.id ?? sub?.subscription_id) === id &&
      sub?.customer?.customer_id === customer && sub.metadata?.checkout_id === checkoutId;
    if (!id || id === winners[0].metadata?.bachsSubscriptionId || !belongs(await getBachsSubscription(id)) ||
        await TalentSubscription.exists({ providerSubscriptionId: id }) ||
        await EmployerSubscription.exists({ providerSubscriptionId: id })) throw Error("subscription ownership conflict");
    const saved = await Payment.updateOne({ ...filter, providerCheckoutId: checkoutId,
      ...(payment.metadata?.switchedTo ? { "metadata.switchedTo": payment.metadata.switchedTo } : { "metadata.retryRoot": root }), "metadata.bachsSubscriptionId": { $in: [null, id] } },
      { $set: { "metadata.bachsSubscriptionId": id } });
    if (!saved.matchedCount) return;
    await cancelBachsTrialSubscription(id);
    const verified = await getBachsSubscription(id);
    if (!belongs(verified) || (verified.status !== "canceled" && verified.cancel_at_period_end !== true))
      throw Error("stop not confirmed");
    await Payment.updateOne(filter, { $set: {
      "metadata.duplicateBilling": verified.status === "canceled" ? "canceled" : "cancel_at_period_end",
      "metadata.billingVerifiedAt": new Date(),
    } });
  } catch {
    console.error("Duplicate Bachs billing requires reconciliation", role, String(paymentId));
    await Payment.updateOne(filter, { $set: { "metadata.billingRetryAt": new Date(Date.now() + 300000) } });
  }
}

// A hosted upgrade is a legitimate purchase. Its previous agreement is tracked
// separately from payments that lost a duplicate checkout race.
export async function reconcileHostedUpgradeBilling(paymentId) {
  const filter = {
    _id: paymentId, provider: "bachs", status: "successful", activationOutcome: "activated",
    "metadata.previousBachsAgreement.status": "pending",
  };
  const payment = await EmployerPayment.findOne(filter).lean();
  if (!payment) return;
  const source = payment.metadata.previousBachsAgreement;
  let step = "local ownership";
  try {
    const request = await SubscriptionDowngrade.findOne({
      _id: payment.metadata.upgradeRequest, role: "employer", account: payment.employer,
      executionPolicy: "payment-upgrade-v1", status: "applied", payment: payment._id,
      toPlan: payment.plan, sourcePayment: source.sourcePayment, providerUpgrade: null,
    }).lean();
    const oldPayment = await EmployerPayment.findOne({
      _id: source.introRef ? source.introPayment : source.sourcePayment,
      employer: payment.employer, provider: "bachs", status: "successful", activationOutcome: "activated",
      ...(source.introRef ? { type: "subscription_intro", txRef: source.introRef } : { type: "subscription" }),
      transactionId: source.transactionId, providerCheckoutId: source.checkoutId,
    }).lean();
    const offer = source.introRef && oldPayment && await IntroOfferAttempt.findOne({
      _id: source.introRef, role: "employer", account: payment.employer, payment: oldPayment._id,
      provider: "bachs", status: "redeemed", providerCheckoutId: source.checkoutId,
      bachsTrialProductId: source.productId,
    }).lean();
    const sourceMatches = source.introRef
      ? offer && (offer.providerCustomerId ?? offer.sharedCustomerId) === source.customerId &&
        (!oldPayment.metadata?.bachsSubscriptionId || oldPayment.metadata.bachsSubscriptionId === source.subscriptionId)
      : oldPayment?.metadata?.bachsSubscriptionId === source.subscriptionId &&
        oldPayment?.metadata?.bachsCustomerId === source.customerId &&
        oldPayment?.metadata?.providerProductId === source.productId;
    if (!request || !oldPayment || !sourceMatches || !source.transactionId || !source.checkoutId ||
        !source.subscriptionId || !source.customerId || !source.productId ||
        source.checkoutId === payment.providerCheckoutId) throw Error("Unverified previous Bachs agreement");

    step = "provider ownership";
    const [target, checkout, previous, oldEvidence] = await Promise.all([
      readBachsPendingPayment(payment),
      getBachsCheckoutSession(source.checkoutId),
      getBachsSubscription(source.subscriptionId),
      source.introRef ? null : readBachsPendingPayment(oldPayment),
    ]);
    const belongs = subscription =>
      (subscription?.id ?? subscription?.subscription_id) === source.subscriptionId &&
      subscription.customer?.customer_id === source.customerId &&
      (subscription.product?.id ?? subscription.product?.product_id ?? subscription.product_id) === source.productId &&
      subscription.metadata?.checkout_id === source.checkoutId &&
      (!subscription.metadata.accountId || subscription.metadata.accountId === String(payment.employer));

    if (target.status !== "successful" || target.transaction.id !== payment.transactionId ||
        !target.transaction.providerSubscriptionId || target.transaction.providerSubscriptionId === source.subscriptionId ||
        checkout.checkout_id !== source.checkoutId || checkout.reference !== oldPayment.txRef ||
        checkout.status !== "completed" || (checkout.customer?.customer_id ?? checkout.customer?.id) !== source.customerId ||
        !belongs(previous) ||
        (!source.introRef && (oldEvidence?.status !== "successful" || oldEvidence.transaction.id !== source.transactionId ||
          oldEvidence.transaction.providerSubscriptionId !== source.subscriptionId)) ||
        await EmployerSubscription.exists({ providerSubscriptionId: source.subscriptionId }) ||
        await TalentSubscription.exists({ providerSubscriptionId: source.subscriptionId }))
      throw Error("Hosted upgrade subscription ownership could not be confirmed");

    step = "provider cancellation";
    await cancelBachsTrialSubscription(source.subscriptionId);
    const verified = await getBachsSubscription(source.subscriptionId);
    if (!belongs(verified) || (verified.status !== "canceled" && verified.cancel_at_period_end !== true))
      throw Error("Previous Bachs agreement is still unresolved");

    step = "record cancellation";
    const stoppedAt = new Date();
    if (offer) await IntroOfferAttempt.updateOne({ _id: offer._id, account: payment.employer, payment: oldPayment._id,
      "renewal.stoppedAt": { $exists: false } }, {
      $set: { "renewal.stoppedAt": stoppedAt }, $unset: { "renewal.dueAt": "" },
    });
    await EmployerPayment.updateOne(filter, {
      $set: {
        "metadata.previousBachsAgreement.status": verified.status === "canceled" ? "canceled" : "cancel_at_period_end",
        "metadata.previousBachsAgreement.verifiedAt": stoppedAt,
      },
      $unset: { "metadata.previousBachsAgreement.retryAt": "" },
    });
  } catch {
    console.error("Previous Bachs agreement requires reconciliation", String(paymentId), step);
    await EmployerPayment.updateOne(filter, {
      $set: { "metadata.previousBachsAgreement.retryAt": new Date(Date.now() + 300000) },
    });
  }
}

export async function reconcileStandardBachsCancellation(requestId) {
  const filter = { _id: requestId, actorType: "user", "bachsBilling.status": "pending" };
  const request = await SubscriptionCancellation.findOne(filter).lean();
  if (!request) return;
  const snapshot = request.bachsBilling;
  const { role } = request;
  try {
    if (!["employer", "talent"].includes(role) ||
        String(request.actorAccount) !== String(request.account) || !request.lastTxRef || !request.lastTransactionId)
      throw Error("Cancellation ownership could not be confirmed");
    const Payment = role === "employer" ? EmployerPayment : TalentPayment;
    const payment = await Payment.findOne({
      [role]: request.account, provider: "bachs", type: "subscription", status: "successful",
      txRef: request.lastTxRef, transactionId: request.lastTransactionId,
      ...(snapshot.payment && { _id: snapshot.payment }),
      ...(snapshot.checkoutId && { providerCheckoutId: snapshot.checkoutId }),
    }).lean();
    if (!payment) throw Error("Original Standard payment was not found");
    const evidence = await readBachsPendingPayment(payment, undefined, { verifyStandardIdentity: true });
    const { providerSubscriptionId: subscriptionId, providerCustomerId: customerId } = evidence.transaction ?? {};
    const productId = payment.metadata?.providerProductId;
    if (evidence.status !== "successful" || evidence.transaction.id !== request.lastTransactionId ||
        !subscriptionId || !customerId || !productId ||
        (snapshot.subscriptionId && snapshot.subscriptionId !== subscriptionId) ||
        (snapshot.customerId && snapshot.customerId !== customerId) ||
        (snapshot.productId && snapshot.productId !== productId))
      throw Error("Standard billing identity could not be confirmed");

    const ownedByAnotherActivation = Subscription => Subscription.exists({
      provider: "bachs", providerSubscriptionId: subscriptionId,
      $nor: [{ _id: request.subscription, lastTxRef: request.lastTxRef,
        lastTransactionId: request.lastTransactionId, status: "canceled" }],
    });
    if (await ownedByAnotherActivation(EmployerSubscription) || await ownedByAnotherActivation(TalentSubscription))
      throw Error("Provider subscription belongs to a different activation");

    await cancelBachsTrialSubscription(subscriptionId);
    const verified = await getBachsSubscription(subscriptionId);
    if ((verified?.id ?? verified?.subscription_id) !== subscriptionId || verified.customer?.customer_id !== customerId ||
        (verified.product?.id ?? verified.product_id) !== productId ||
        verified.metadata?.checkout_id !== payment.providerCheckoutId ||
        verified.metadata?.accountId !== String(request.account) || verified.metadata?.txRef !== request.lastTxRef ||
        (verified.status !== "canceled" && verified.cancel_at_period_end !== true))
      throw Error("Bachs renewal stop is unconfirmed");
    const status = verified.status === "canceled" ? "canceled" : "cancel_at_period_end";
    await SubscriptionCancellation.updateOne(filter, {
      $set: { "bachsBilling.status": status, "bachsBilling.subscriptionId": subscriptionId,
        "bachsBilling.customerId": customerId, "bachsBilling.productId": productId,
        "bachsBilling.checkoutId": payment.providerCheckoutId, "bachsBilling.payment": payment._id,
        "bachsBilling.verifiedAt": new Date() },
      $unset: { "bachsBilling.retryAt": "" },
    });
    return status;
  } catch {
    console.error("Standard Bachs cancellation requires reconciliation", String(requestId));
    await SubscriptionCancellation.updateOne(filter, {
      $set: { "bachsBilling.retryAt": new Date(Date.now() + 300000) },
    });
    return "pending";
  }
}

export function startDuplicateBillingRecovery() {
  let running = false;
  async function recover() {
    if (running) return;
    running = true;
    try {
      for (const [role, Payment] of [["talent", TalentPayment], ["employer", EmployerPayment]]) {
        const rows = await Payment.find({ provider: "bachs", "metadata.duplicateBilling": "pending",
          $or: [{ "metadata.billingRetryAt": null }, { "metadata.billingRetryAt": { $lte: new Date() } }],
        }).select("_id").limit(10).lean();
        for (const row of rows) await reconcileDuplicateBilling(role, row._id);
      }
      const upgrades = await EmployerPayment.find({ provider: "bachs", status: "successful",
        "metadata.previousBachsAgreement.status": "pending",
        $or: [{ "metadata.previousBachsAgreement.retryAt": null },
          { "metadata.previousBachsAgreement.retryAt": { $lte: new Date() } }],
      }).select("_id").limit(10).lean();
      for (const payment of upgrades) await reconcileHostedUpgradeBilling(payment._id);
      const cancellations = await SubscriptionCancellation.find({ "bachsBilling.status": "pending",
        $or: [{ "bachsBilling.retryAt": null }, { "bachsBilling.retryAt": { $lte: new Date() } }],
      }).select("_id").limit(10).lean();
      for (const request of cancellations) await reconcileStandardBachsCancellation(request._id);
    } catch {
      console.error("Duplicate Bachs billing recovery failed");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(recover, 60000);
  timer.unref();
  return () => clearInterval(timer);
}
