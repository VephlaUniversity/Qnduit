import { cancelBachsTrialSubscription } from "../utils/bachs.js";
import { randomUUID } from "node:crypto";
import { bachsTalentFeeVersions, hasCurrentIntroConsent, hasLegacyTalentMonthlyConsent, introVersion, revisedIntroVersions } from "./introConsent.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionLifecycle, SubscriptionProviderEvent } from "../models/SubscriptionLifecycle.js";
import { introProvider, introMerchantFor } from "./introProviders.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";
import {
  hasUnresolvedSubscriptionPayment, retainVerifiedSubscriptionCharge, withSubscriptionLifecycleTransaction, writeSubscriptionPeriod,
} from "./subscriptionLifecycle.js";

const hour = 3_600_000;
const poll = 60_000;
const scopes = ["active", "past_due"];
const eligiblePlans = { talent: "public", employer: "platinum" };
const legacyRenewalMinor = 599;
const currency = "USD";

export function introRenewalGatewayReady(gateway) {
  return typeof gateway?.submit === "function" && typeof gateway.lookup === "function" &&
    typeof gateway.isRetryableDecline === "function";
}

function nextMonth(start) {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

function withOffer(offer, work) {
  return withSubscriptionLifecycleTransaction(offer.role, offer.account, async context => {
    const current = await IntroOfferAttempt.findById(offer._id).select("+agreement").session(context.session);
    if (current?.status !== "redeemed") return;
    const subscription = await context.Subscription.findOne({ [offer.role]: offer.account })
      .select("+introOfferRef").session(context.session);
    return work({ ...context, offer: current, subscription });
  }, { allowMissingAccount: true });
}

function canRenew({ account, subscription, offer, state }) {
  const consent = offer.consent;
  const revised = revisedIntroVersions.includes(consent?.version);
  const renewalPlan = revised ? consent.renewalPlan : eligiblePlans[offer.role];
  const expectedPlan = subscription?.introExpiresAt ? eligiblePlans[offer.role] : renewalPlan;
  return consent?.acceptedAt instanceof Date && consent.currency === currency && consent.interval === "monthly" &&
    Boolean(offer.transactionId) &&
    account?.accountStatus === "active" && account.isVerified &&
    subscription?.introOfferRef === offer._id && subscription.provider === introProvider(offer) &&
    subscription.plan === expectedPlan && !subscription.accessPlan &&
    scopes.includes(subscription.status) && !subscription.cancelAtPeriodEnd && !subscription.endedAt &&
    !offer.renewal.stoppedAt && state.generation === offer.renewal.generation;
}

function stop(schedule, now) {
  schedule.stoppedAt ??= now;
  schedule.dueAt = undefined;
}

// Reserve and make the last cancellation check in the same lifecycle transaction.
// A committed dispatch is in flight. Replays can look it up, never submit it again.
async function claim(offer, now, feePreference) {
  return withOffer(offer, async context => {
    const { offer: current, subscription, session, Payment } = context;
    const schedule = current.renewal;
    if (!schedule || schedule.pendingRef || schedule.consentRequiredAt || !schedule.dueAt || schedule.dueAt > now) return;
    if (!canRenew(context) || (schedule.retry && (!subscription.graceEndsAt || subscription.graceEndsAt <= now))) {
      stop(schedule, now);
      await current.save({ session });
      return;
    }
    const legacyPaid = current.role === "talent" && !subscription.introExpiresAt &&
      hasLegacyTalentMonthlyConsent(current.consent);
    const exactOnly = current.role === "talent" && introProvider(current) === "bachs" &&
      !bachsTalentFeeVersions.includes(current.consent.version);
    // Never use a later charge mismatch as the first check of the customer's authorization.
    if (exactOnly && !["org_pays", "customer_pays"].includes(feePreference)) return;
    if ((exactOnly && feePreference !== "org_pays") ||
        (!legacyPaid && !hasCurrentIntroConsent(current.consent, current.role))) {
      schedule.consentRequiredAt = now;
      await current.save({ session });
      return;
    }
    if (await hasUnresolvedSubscriptionPayment({ ...context, role: current.role, accountId: current.account })) return;
    const { renewalPlan = subscription.plan, renewalMinor } = current.consent;
    const txRef = "QND-INTRO-RENEWAL-" + randomUUID();
    await Payment.create([{
      [current.role]: current.account, plan: renewalPlan, type: "subscription_renewal",
      provider: introProvider(current), status: "pending", txRef, amount: renewalMinor / 100, currency,
      metadata: { introRenewalRef: current._id, sourceTxRef: subscription.lastTxRef },
    }], { session });
    schedule.pendingRef = txRef;
    schedule.reconcileAt = new Date(now.getTime() + poll);
    schedule.dueAt = undefined;
    await current.save({ session });
    return { txRef, role: current.role, sourceTransactionId: current.transactionId, agreement: current.agreement?.toObject(),
      sourceKind: current.role === "talent" && [introVersion, ...bachsTalentFeeVersions].includes(current.consent.version) ? "card_setup" : "payment",
      amount: renewalMinor / 100, currency };
  });
}

// Only events persisted by the signature-verifying Bachs webhook may establish fee ownership.
// Saved-card events can omit reference. The authenticated payment lookup always supplies it.
export function matchesCustomerFee(data, transaction, baseMinor) {
  const gross = usdMinorUnits(transaction.amount);
  const fee = transaction.processingFeeMinor;
  return Number.isSafeInteger(fee) && fee > 0 && gross !== null && gross - fee === baseMinor &&
    data?.charge_id === transaction.id && !data.checkout_id &&
    (data.reference == null || data.reference === transaction.tx_ref) &&
    data.status === "SUCCEEDED" && data.currency === currency && usdMinorUnits(data.amount) === gross &&
    data.fee_bearer === "customer" && data.processing_fee_currency === currency &&
    usdMinorUnits(data.processing_fee) === fee && data.settlement_currency === currency &&
    usdMinorUnits(data.settlement_amount) === baseMinor;
}

export async function settleVerifiedIntroRenewal({ role, paymentId, offerRef, transaction, gateway, now = new Date() }) {
  const owner = await IntroOfferAttempt.findById(offerRef).select("role account").lean();
  if (!owner || owner.role !== role) return { activated: false, reason: "intro_renewal_missing" };
  return withOffer(owner, async context => {
    const { offer, Payment, Subscription, state, session, subscription } = context;
    const payment = await Payment.findById(paymentId).session(session);
    const schedule = offer.renewal;
    if (!schedule || !payment || payment.type !== "subscription_renewal" ||
        payment.metadata?.introRenewalRef !== offer._id || String(payment[role]) !== String(offer.account)) {
      return { activated: false, reason: "intro_renewal_missing" };
    }
    if (introProvider(transaction) !== payment.provider || payment.provider !== introProvider(offer)) {
      return { activated: false, reason: "intro_renewal_provider_mismatch" };
    }
    const id = String(transaction?.id ?? "");
    const successful = transaction?.status === "successful";
    if (!id || transaction.tx_ref !== payment.txRef || (!successful && transaction.status !== "failed")) {
      return { activated: false, reason: "intro_renewal_unconfirmed" };
    }
    const revised = revisedIntroVersions.includes(offer.consent?.version);
    const expectedMinor = revised ? offer.consent.renewalMinor : legacyRenewalMinor;
    const expectedPlan = revised ? offer.consent.renewalPlan : eligiblePlans[role];
    const bachsTalent = payment.provider === "bachs" && role === "talent";
    const gross = usdMinorUnits(transaction.amount);
    const boundId = payment.metadata.providerChargeId;
    const linked = !bachsTalent || ((!boundId || id === boundId) && !transaction.checkoutId);
    const fullAmount = gross !== null && usdMinorUnits(transaction.charged_amount ?? transaction.amount) === gross;
    let customerFee = false;
    if (bachsTalent && successful && linked && fullAmount && transaction.currency === currency &&
        bachsTalentFeeVersions.includes(offer.consent.version) && gross > expectedMinor &&
        gross - expectedMinor === transaction.processingFeeMinor && payment.status === "pending" &&
        schedule.pendingRef === payment.txRef) {
      const events = await SubscriptionProviderEvent.find({
        provider: "bachs", eventType: "collection.succeeded", "payload.data.charge_id": id,
      }).select("payload.data").session(session).lean();
      // Polling can see the successful receipt before Bachs delivers its signed collection.
      // Keep the original pending reference for reconciliation, never resubmit it.
      if (!events.length && now - payment.createdAt < 10 * poll) {
        return { activated: false, reason: "intro_renewal_awaiting_fee_evidence" };
      }
      customerFee = events.length > 0 && events.every(event =>
        matchesCustomerFee(event.payload.data, transaction, expectedMinor));
    }
    const exact = linked && fullAmount && (gross === expectedMinor || customerFee) &&
      transaction.currency === currency && payment.currency === currency && usdMinorUnits(payment.amount) === expectedMinor &&
      payment.plan === expectedPlan && transaction.payment_type === "card";
    // An unmatched decline cannot license another charge. A matched reference
    // with a verified but incorrect collection is kept for manual review.
    const collectible = successful && /^[A-Z]{3}$/.test(transaction.currency || "") &&
      Number.isFinite(Number(transaction.amount)) && Number(transaction.amount) > 0;
    if (!exact && !collectible) return { activated: false, reason: "intro_renewal_unconfirmed" };
    const ownership = { role, account: offer.account, payment: payment._id };
    if (payment.status !== "pending" || schedule.pendingRef !== payment.txRef) {
      if (successful && (payment.status !== "successful" || payment.transactionId !== id)) {
        await retainVerifiedSubscriptionCharge(transaction, { ...ownership, outcome: "intro_renewal_extra_charge" }, session, true);
      }
      return { activated: false, reason: "intro_renewal_replay" };
    }

    const consentValid = revised ? hasCurrentIntroConsent(offer.consent, role) :
      offer.consent?.renewalMinor === legacyRenewalMinor;
    const current = consentValid && canRenew(context) && subscription.lastTxRef === payment.metadata.sourceTxRef;
    const activated = successful && exact && current;
    const reason = activated ? "activated" : successful ? "intro_renewal_requires_reconciliation" : "intro_renewal_declined";
    if (successful) await retainVerifiedSubscriptionCharge(transaction, { ...ownership, outcome: reason }, session, true);
    payment.set({
      status: successful ? "successful" : "failed", transactionId: id, activationOutcome: reason,
      ...(successful ? { paidAt: now, flwRef: transaction.flw_ref } : {}),
    });
    if (activated && customerFee) {
      payment.set("metadata.verifiedGrossMinor", gross);
      payment.set("metadata.processingFeeMinor", transaction.processingFeeMinor);
    }
    if (!successful) payment.set("metadata.collectionClosed", true);
    await payment.save({ session });
    schedule.pendingRef = undefined;
    schedule.reconcileAt = undefined;

    const continuesLegacyMonthly = role === "talent" && !subscription?.introExpiresAt &&
      hasLegacyTalentMonthlyConsent(offer.consent);
    if (activated) {
      const periodEnd = nextMonth(now);
      await writeSubscriptionPeriod({
        ...context, role, now, plan: payment.plan, provider: subscription.provider, introOfferRef: offer._id, periodEnd,
        billing: { lastTxRef: payment.txRef, lastTransactionId: id },
      });
      await SubscriptionLifecycle.updateOne({ _id: state._id }, { $set: { activePayment: payment._id } }, { session });
      if (revised || continuesLegacyMonthly) {
        schedule.dueAt = periodEnd;
        schedule.retry = false;
      } else {
        stop(schedule, now);
      }
    } else if (!successful && current && !schedule.retry) {
      await Subscription.updateOne({ _id: subscription._id }, {
        $set: { status: "past_due", graceEndsAt: new Date(now.getTime() + 12 * hour) },
      }, { session });
      if ((revised || continuesLegacyMonthly) && gateway?.isRetryableDecline(transaction) === true) {
        schedule.retry = true;
        schedule.dueAt = new Date(now.getTime() + 6 * hour);
      } else {
        stop(schedule, now);
      }
    } else {
      stop(schedule, now);
    }
    await offer.save({ session });
    return { activated, reason };
  });
}

async function reconcile(offer, gateway, txRef, now) {
  const payment = await withOffer(offer, ({ Payment, session }) =>
    Payment.findOne({ txRef, provider: introProvider(offer), status: "pending" })
      .select("_id metadata.providerChargeId").session(session).lean());
  if (!payment) return;
  let transaction;
  try { transaction = await gateway.lookup(txRef, { providerChargeId: payment.metadata?.providerChargeId }); }
  catch { return; }
  if (transaction) await settleVerifiedIntroRenewal({
    role: offer.role, offerRef: offer._id, paymentId: payment._id, transaction, gateway, now,
  });
}

// Batch 2 redemptions predate the schedule. Attach only a verified, still-linked
// original activation and honor any cancellation already on the subscription.
async function attachExisting(offer) {
  return withOffer(offer, async ({ offer: current, subscription, Payment, state, session }) => {
    if (current.renewal) return;
    const payment = await Payment.findById(current.payment).session(session);
    if (!subscription?.introExpiresAt || subscription.lastTxRef !== current._id ||
        subscription.lastTransactionId !== current.transactionId || subscription.cancelAtPeriodEnd ||
        subscription.endedAt || subscription.status !== "active" || subscription.plan !== eligiblePlans[current.role] ||
        payment?.status !== "successful" || payment.type !== "subscription_intro" ||
        String(state.activePayment) !== String(payment._id)) {
      current.renewal = { stoppedAt: new Date() };
    } else {
      subscription.introOfferRef = current._id;
      await subscription.save({ session });
      current.renewal = { dueAt: subscription.introExpiresAt, generation: state.generation };
    }
    await current.save({ session });
  });
}

async function processOffer(operation) {
  try { await operation(); }
  catch (error) { console.error("Intro renewal processing failed:", error.code ?? "renewal_error"); }
}

export async function runIntroRenewals({ gateway, gatewayForProvider = provider => provider === "flutterwave" ? gateway : null, canDispatch = () => true, clock = () => new Date(), limit = 50 }) {
  const providers = ["flutterwave", "bachs"].filter(provider => introRenewalGatewayReady(gatewayForProvider(provider)));
  if (!providers.length) return;
  const providerFilter = { $or: [{ provider: { $in: providers } },
    ...(providers.includes("flutterwave") ? [{ provider: { $exists: false } }] : []),
  ] };
  const now = clock();
  const existing = await IntroOfferAttempt.find({ ...providerFilter, status: "redeemed", renewal: { $exists: false } }).limit(limit).lean();
  for (const offer of existing) await processOffer(() => attachExisting(offer));
  const pending = await IntroOfferAttempt.find({ ...providerFilter, status: "redeemed", "renewal.reconcileAt": { $lte: now } })
    .sort({ "renewal.reconcileAt": 1 }).limit(limit).lean();
  for (const offer of pending) {
    const txRef = offer.renewal.pendingRef;
    if (!txRef) continue;
    await processOffer(async () => {
      const lease = await IntroOfferAttempt.updateOne({
        _id: offer._id, "renewal.pendingRef": txRef, "renewal.reconcileAt": { $lte: now },
      }, { $set: { "renewal.reconcileAt": new Date(now.getTime() + poll) } });
      if (lease.modifiedCount === 1) await reconcile(offer, gatewayForProvider(introProvider(offer)), txRef, clock());
    });
  }
  const held = providers.flatMap(provider => Object.keys(eligiblePlans)
    .filter(role => !canDispatch(role, true, provider))
    .map(role => ({ role, "consent.version": { $in: revisedIntroVersions }, ...(provider === "bachs"
      ? { provider } : { provider: { $in: [null, "flutterwave"] } }) })));
  const due = await IntroOfferAttempt.find({
    ...providerFilter, bachsTrialProductId: { $exists: false }, status: "redeemed", "renewal.dueAt": { $lte: now }, "renewal.consentRequiredAt": { $exists: false },
    ...(held.length && { $nor: held }),
  })
    .sort({ "renewal.dueAt": 1 }).limit(limit).lean();
  for (const offer of due) {
    const provider = introProvider(offer);
    if (!canDispatch(offer.role, revisedIntroVersions.includes(offer.consent?.version), provider)) continue;
    const selectedGateway = gatewayForProvider(provider);
    await processOffer(async () => {
      // Read the account preference before the transaction, never inside a retried transaction.
      const exactOnly = provider === "bachs" && offer.role === "talent" && !bachsTalentFeeVersions.includes(offer.consent.version);
      const preference = exactOnly ? await selectedGateway.getFeePreference?.() : undefined;
      const charge = await claim(offer, clock(), preference);
      if (!charge) return;
      try {
        const result = await selectedGateway.submit(charge);
        if (typeof result?.providerChargeId === "string" && result.providerChargeId) {
          await withOffer(offer, ({ Payment, session }) => Payment.updateOne({
            txRef: charge.txRef, provider, status: "pending",
          }, { $set: { "metadata.providerChargeId": result.providerChargeId } }, { session }));
        }
      } catch { /* A lost submission response is an unknown collection outcome. */ }
      await reconcile(offer, selectedGateway, charge.txRef, clock());
    });
  }
}

export async function stopIntroRenewal({ role, accountId, now = new Date() }) {
  return withSubscriptionLifecycleTransaction(role, accountId, async ({ Subscription, session }) => {
    const subscription = await Subscription.findOne({ [role]: accountId }).select("+introOfferRef").session(session);
    const offer = subscription?.introOfferRef && await IntroOfferAttempt.findOne({
      _id: subscription.introOfferRef, role, account: accountId, status: "redeemed",
    }).session(session);
    if (!offer?.renewal) {
      throw Object.assign(new Error("No intro renewal schedule was found."), {
        status: 409, code: "SUBSCRIPTION_INTRO_RENEWAL_MISSING",
      });
    }
    if (offer.bachsTrialProductId && !subscription.cancelAtPeriodEnd && subscription.status !== "canceled") {
      const result = await cancelBachsTrialSubscription(subscription.providerSubscriptionId);
      if ((result?.subscription_id ?? result?.id) !== subscription.providerSubscriptionId ||
          result.customer?.customer_id !== subscription.providerCustomerId ||
          (result.product_id ?? result.product?.product_id ?? result.product?.id) !== offer.bachsTrialProductId ||
          !(result.cancel_at_period_end === true || result.status === "canceled")) {
        throw Object.assign(new Error("Bachs has not confirmed cancellation."), { status: 502 });
      }
    }
    if (!subscription.cancelAtPeriodEnd && subscription.status !== "canceled") {
      const keepAccess = subscription.status === "active" && subscription.currentPeriodEnd > now && !subscription.endedAt;
      subscription.set(keepAccess
        ? { cancelAtPeriodEnd: true, canceledAt: now }
        : { status: "canceled", canceledAt: now, endedAt: now, graceEndsAt: undefined });
      await subscription.save({ session });
    }
    stop(offer.renewal, now);
    await offer.save({ session });
    return {
      success: true, renewalStopped: true,
      accessEndsAt: subscription.endedAt ?? subscription.currentPeriodEnd,
      chargeInFlight: Boolean(offer.renewal.pendingRef),
    };
  });
}

export function startIntroRenewalWorker(readMerchant, canDispatch) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runIntroRenewals({
      gatewayForProvider: provider => introMerchantFor(readMerchant(), provider)?.renewals,
      canDispatch,
    }); }
    catch (error) { console.error("Intro renewal tick failed:", error.code ?? "renewal_error"); }
    finally { running = false; }
  };
  const timer = setInterval(tick, poll);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
