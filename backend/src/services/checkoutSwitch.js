import { randomUUID } from "node:crypto";
import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { TALENT_PLANS } from "../config/talentPlans.js";
import { getActiveSubscriptionPaymentProvider } from "../config/paymentProvider.js";
import { DiscountCheckoutAttempt } from "../models/DiscountCheckoutAttempt.js";
import { IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionCharge, SubscriptionDowngrade, SubscriptionLifecycle } from "../models/SubscriptionLifecycle.js";
import { withSubscriptionLifecycleTransaction } from "./subscriptionLifecycle.js";
import { getIntroOffer } from "./introOffer.js";
import { confirmPendingCheckoutInitialization, verifyCheckout, verifyRetryCheckout } from "./pendingPayment.js";
import { isIntroCheckoutUrl } from "./introProviders.js";
import { readBachsPendingPayment } from "./pendingPaymentGateway.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";

const conflict = () => Object.assign(new Error("Your checkout changed. Check its status before continuing."), {
  status: 409, statusCode: 409, code: "SUBSCRIPTION_CHECKOUT_STALE",
});
export const switchable = payment => payment?.provider === "bachs" &&
  ["subscription", "subscription_intro"].includes(payment.type) && ["pending", "failed"].includes(payment.status) &&
  !payment.transactionId && !payment.paidAt && !payment.metadata?.discountCheckoutAttemptId &&
  !payment.metadata?.upgradeRequest && !payment.metadata?.introRenewalRef;

// Older replacements have a retryRoot but no stored timestamp. Resolve their original row.
export async function recoveryWindow(payment, { Payment, role, accountId, session }, now = Date.now()) {
  if (!switchable(payment) || payment.metadata?.collectionClosed || payment.metadata?.replacedBy) return {};
  const root = payment.metadata?.retryRoot;
  const inherited = payment.metadata?.recoveryStartedAt;
  const replacement = inherited || (root && root !== payment.txRef);
  let initialized = payment.metadata?.checkoutInitialized === true;
  if (replacement && !initialized && payment.providerCheckoutId) {
    if (payment.type === "subscription") {
      initialized = isIntroCheckoutUrl("bachs", payment.metadata?.checkoutUrl);
    } else {
      const attempt = await IntroOfferAttempt.findOne({ _id: payment.txRef, role, account: accountId,
        payment: payment._id, provider: "bachs", providerCheckoutId: payment.providerCheckoutId, status: "ready",
      }).select("+checkoutUrl checkoutQuote bachsIntroFeeProductId").session(session).lean();
      initialized = isIntroCheckoutUrl("bachs", attempt?.checkoutUrl) &&
        (!attempt.bachsIntroFeeProductId || Boolean(attempt.checkoutQuote));
    }
  }
  let original = initialized ? payment.createdAt : inherited ?? payment.createdAt;
  if (!initialized && replacement && !inherited) {
    original = (await Payment.findOne({ [role]: accountId, provider: "bachs", txRef: root })
      .select("createdAt").session(session).lean())?.createdAt;
  }
  if (!original) return {};
  const startedAt = new Date(original);
  const deadline = startedAt.getTime() + 24 * 60 * 60 * 1000;
  if (!Number.isFinite(deadline)) return {};
  return { startedAt, recoveryAt: new Date(deadline), canReplace: now >= deadline &&
    !(new Date(payment.metadata?.launchingUntil) > new Date(now)) };
}

async function snapshot(user, context) {
  const { state, Payment, Subscription, session } = context;
  if (getActiveSubscriptionPaymentProvider() !== "bachs" || !context.account?.isVerified ||
      context.account.accountStatus !== "active" || await Subscription.exists({
        [user.role]: user._id, status: { $in: ["active", "past_due"] },
      }).session(session)) throw conflict();
  if (await DiscountCheckoutAttempt.exists({ role: user.role, account: user._id, status: "held" }).session(session)) throw conflict();
  if (await Payment.exists({ [user.role]: user._id, "metadata.duplicateBilling": "pending" }).session(session) ||
      (user.role === "employer" && await SubscriptionDowngrade.exists({
        role: user.role, account: user._id, status: "awaiting_payment", "providerUpgrade.subscriptionId": { $exists: true },
      }).session(session))) throw conflict();
  const saved = state.checkoutSwitch?.generation === state.generation ? state.checkoutSwitch : null;
  const id = saved?.sourceId || state.pendingPayment;
  if (!id) throw conflict();
  const source = await Payment.findOne({ _id: id, [user.role]: user._id }).session(session).lean();
  if (!switchable(source) || new Date(source.metadata?.launchingUntil) > new Date()) throw conflict();
  const root = source.metadata?.retryRoot;
  const rows = root ? await Payment.find({ [user.role]: user._id, "metadata.retryRoot": root,
    "metadata.switchedTo": { $exists: false },
  }).session(session).lean() : [source];
  const recovery = await recoveryWindow(source, { ...context, role: user.role, accountId: user._id });
  if (!rows.every(switchable) || (state.pendingPayment && !rows.some(row => String(row._id) === String(state.pendingPayment)))) throw conflict();
  if (await Payment.exists({ [user.role]: user._id, _id: { $nin: rows.map(row => row._id) },
    provider: "bachs", status: { $in: ["pending", "failed"] }, "metadata.collectionClosed": { $ne: true },
    "metadata.switchedTo": { $exists: false },
    providerCheckoutId: { $type: "string" },
  }).session(session)) throw conflict();
  return { source, rows, saved, recovery, generation: state.generation, revision: saved?.revision || source.txRef };
}

export async function checkoutSwitchOptions(user, merchant) {
  const { source, saved, revision } = await withSubscriptionLifecycleTransaction(user.role, user._id, ctx => snapshot(user, ctx));
  const catalog = user.role === "employer" ? EMPLOYER_PLANS : TALENT_PLANS;
  const options = Object.entries(catalog).filter(([, price]) => price.bachsProductId).map(([plan, price]) => ({
    type: "subscription", plan, amountMinor: usdMinorUnits(price.amount), currency: price.currency,
  }));
  const offer = await getIntroOffer({ role: user.role, accountId: user._id, merchant });
  if (offer.available) for (const terms of offer.renewalOptions || [offer.terms]) {
    options.push({ type: "subscription_intro", plan: terms.renewalPlan, amountMinor: terms.initialMinor,
      currency: terms.currency, termsVersion: terms.version, renewalMinor: terms.renewalMinor,
      summary: terms.summary, authorization: terms.authorization });
  }
  let plan = source.plan;
  if (source.type === "subscription_intro") {
    const attempt = await IntroOfferAttempt.findOne({ _id: source.txRef, role: user.role, account: user._id, payment: source._id }).lean();
    if (!attempt?.consent?.renewalPlan) throw conflict();
    plan = attempt.consent.renewalPlan;
  }
  return { revision, source: { id: String(source._id), type: source.type, plan, amountMinor: usdMinorUnits(source.amount), currency: source.currency },
    options: options.filter(option => option.type !== source.type || option.plan !== plan), selected: saved?.target };
}

export async function confirmCheckoutSwitch(user, merchant, input) {
  const preview = await checkoutSwitchOptions(user, merchant);
  if (input?.revision !== preview.revision) throw conflict();
  const target = preview.options.find(option => option.type === input.type && option.plan === input.plan &&
    option.amountMinor === input.amountMinor && option.termsVersion === input.termsVersion &&
    option.renewalMinor === input.renewalMinor && option.currency === input.currency);
  if (!target || (target.type === "subscription_intro" && input.accepted !== true)) throw conflict();
  const { rows } = await withSubscriptionLifecycleTransaction(user.role, user._id, async ctx => {
    const view = await snapshot(user, ctx);
    if (view.revision !== input.revision) throw conflict();
    return view;
  });
  let waiting = false;
  const closed = new Set();
  let open = false;
  for (const row of rows) {
    if (row.metadata?.collectionClosed) {
      closed.add(row.txRef);
      continue;
    }
    const intro = row.type === "subscription_intro" && await IntroOfferAttempt.findOne({
      _id: row.txRef, account: user._id, role: user.role, payment: row._id, providerCheckoutId: row.providerCheckoutId,
    }).select("+checkoutUrl").lean();
    if (row.type === "subscription_intro" && !intro) throw conflict();
    let result;
    try {
      const evidence = await readBachsPendingPayment(row, intro?.checkoutUrl ?? row.metadata?.checkoutUrl);
      if (evidence.initialized) await confirmPendingCheckoutInitialization(user, row, intro);
      if (evidence.status === "successful" || intro && evidence.status !== "closed") {
        const settled = await verifyCheckout(user, merchant, row);
        if (evidence.status === "successful" || ["successful", "duplicate", "closed"].includes(settled.status)) throw conflict();
      }
      result = evidence.status !== "closed" ? evidence : await readBachsPendingPayment(row, intro?.checkoutUrl ?? row.metadata?.checkoutUrl, {
        switching: true, expectedCustomer: intro?.providerCustomerId ?? intro?.sharedCustomerId,
      });
    } catch (error) {
      if (error.code === "SUBSCRIPTION_CHECKOUT_STALE") throw error;
      waiting = true;
      continue;
    }
    if (result.status === "successful") {
      await verifyCheckout(user, merchant, row);
      throw conflict();
    }
    if (result.status === "closed") closed.add(row.txRef);
    if (result.status === "open") open = true;
    if (result.status !== "closed") waiting = true;
  }
  return withSubscriptionLifecycleTransaction(user.role, user._id, async ctx => {
    const current = await snapshot(user, ctx);
    if (current.revision !== input.revision || rows.length !== current.rows.length ||
        !rows.every(row => current.rows.some(other => other.txRef === row.txRef && other.providerCheckoutId === row.providerCheckoutId))) throw conflict();
    if (waiting && !current.recovery.canReplace) return { waiting: true, open };
    const grant = randomUUID();
    await SubscriptionLifecycle.updateOne({ _id: ctx.state._id }, { $set: { checkoutSwitch: {
      revision: randomUUID(), generation: current.generation, sourceId: String(current.source._id), target,
      grant, expiresAt: new Date(Date.now() + 60_000),
      sources: rows.map(row => ({ id: String(row._id), checkout: row.providerCheckoutId ?? null, closed: closed.has(row.txRef) })),
    } } }, { session: ctx.session });
    return { switchRef: grant };
  });
}

// Runs in the target payment's creation transaction. A losing concurrent create rolls back everything.
export async function consumeCheckoutSwitch(context, selection) {
  const { role, accountId, state, Payment, session } = context;
  const intent = state.checkoutSwitch;
  if (!selection.switchRef || intent?.grant !== selection.switchRef || intent.generation !== state.generation ||
      !(new Date(intent.expiresAt) > new Date()) || selection.provider !== "bachs" || selection.retryRef !== undefined) throw conflict();
  const target = intent.target;
  if (target.type !== selection.type || target.plan !== (selection.renewalPlan || selection.plan) ||
      target.amountMinor !== usdMinorUnits(selection.amount) || target.currency !== selection.currency ||
      target.termsVersion !== selection.termsVersion || target.renewalMinor !== selection.renewalMinor) throw conflict();
  const { rows, recovery } = await snapshot({ role, _id: accountId }, context);
  if (rows.length !== intent.sources.length) throw conflict();
  for (const source of intent.sources) {
    const row = rows.find(candidate => String(candidate._id) === source.id && (candidate.providerCheckoutId ?? null) === source.checkout);
    if (!switchable(row) || await SubscriptionCharge.exists({ txRef: row.txRef }).session(session)) throw conflict();
    if (!source.closed && !recovery.canReplace) throw conflict();
    await Payment.updateOne({ _id: row._id }, { $set: {
      ...(source.closed ? { status: "failed", failureReason: "provider_checkout_closed", "metadata.collectionClosed": true }
        : { "metadata.replacedBy": selection.txRef }),
      "metadata.switchedTo": selection.txRef,
    }, $unset: { "metadata.retryRef": 1 } }, { session });
    if (row.type === "subscription_intro") {
      const closed = await IntroOfferAttempt.updateOne({ _id: row.txRef, role, account: accountId, payment: row._id,
        provider: "bachs", providerCheckoutId: source.checkout, status: { $in: ["initializing", "ready", "unconfirmed", "rejected"] },
        transactionId: null }, { $set: { switchedTo: selection.txRef,
          ...(source.closed ? { status: "rejected" } : { replacedBy: selection.txRef }),
        } }, { session });
      if (!closed.matchedCount) throw conflict();
    }
  }
  await SubscriptionLifecycle.updateOne({ _id: state._id }, { $unset: { checkoutSwitch: 1, pendingPayment: 1 } }, { session });
  state.pendingPayment = null;
  return { switchSources: intent.sources.map(row => row.id),
    ...(intent.sources.some(row => !row.closed) && { recoveryStartedAt: recovery.startedAt }) };
}

export async function continueCheckoutSelection({ user, merchant, type, plan, retryRef, accepted, termsVersion }, launch) {
  if (retryRef !== undefined) await verifyRetryCheckout(user, merchant, retryRef);
  const sourceId = retryRef === undefined && getActiveSubscriptionPaymentProvider() === "bachs"
    ? (await SubscriptionLifecycle.findById(`${user.role}:${user._id}`).select("pendingPayment").lean())?.pendingPayment
    : null;
  try {
    return await launch();
  } catch (error) {
    if (retryRef !== undefined || getActiveSubscriptionPaymentProvider() !== "bachs" ||
        !["SUBSCRIPTION_PAYMENT_UNRESOLVED", "INTRO_CHECKOUT_UNRESOLVED"].includes(error.code)) throw error;

    const preview = await checkoutSwitchOptions(user, merchant);
    if (String(sourceId) !== preview.source.id) throw conflict();
    const target = preview.options.find(option => option.type === type && option.plan === plan &&
      option.termsVersion === termsVersion);
    if (!target) throw error;
    const result = await confirmCheckoutSwitch(user, merchant, { ...target, revision: preview.revision, accepted });
    if (result.waiting) {
      throw Object.assign(conflict(), {
        message: result.open
          ? "Your earlier checkout can still take payment. Resume it or try again when recovery is available."
          : "Your earlier payment is still being checked. Refresh Payment Status, then try again.",
      });
    }
    return launch(result.switchRef);
  }
}
