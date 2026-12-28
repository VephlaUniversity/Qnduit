import crypto from "node:crypto";
import EmployerPayment from "../models/EmployerPayment.js";
import { SubscriptionDowngrade as History, SubscriptionLifecycle as Lifecycle } from "../models/SubscriptionLifecycle.js";
import { requireNoUnresolvedSubscriptionPayment, withSubscriptionLifecycleTransaction } from "./subscriptionLifecycle.js";
import { loadSubscriptionEvidence, subscriptionStatusFromEvidence } from "./subscriptionStatus.js";
import { employerRequestActivation, employerPlanRequestDto } from "./employerPlanRequest.js";
import { EMPLOYER_PLAN_ORDER, PLAN_REQUEST_ID, employerPlanAction, employerPlanRequestKey, planRequestHash } from "../utils/employerPlanRequest.js";
import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import {
  getActiveSubscriptionPaymentProvider,
} from "../config/paymentProvider.js";
import {
  getBachsSubscription,
  updateBachsSubscriptionPlan,
} from "../utils/bachs.js";

export const UPGRADE_POLICY = "payment-upgrade-v1";
export const UPGRADE_AUDIENCE = "employer-payment-upgrade";
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const eligible = status => ["active", "unpaid", "expired", "cancelled"].includes(status.status) && !["successful_payment_not_linked", "subscription_pending"].includes(status.reason);

export async function checkNewEmployerUpgrade({ accountId, plan, selected, state, session = null }) {
  const evidence = await loadSubscriptionEvidence({ role: "employer", accountId, session });
  const status = subscriptionStatusFromEvidence(evidence, { role: "employer" });
  const activationFingerprint = employerRequestActivation(evidence.subscription, state, accountId);
  if (selected.accountId !== accountId || selected.fromPlan !== status.effectivePlan || selected.activationFingerprint !== activationFingerprint || selected.executionPolicy !== UPGRADE_POLICY) throw fail(409, "SUBSCRIPTION_SELECTION_STALE", "Your current plan changed. Refresh before checkout.");
  if (!eligible(status)) throw fail(409, "SUBSCRIPTION_EVIDENCE_UNAVAILABLE", "Your current subscription evidence needs review before checkout.");
  if (employerPlanAction(status.effectivePlan, plan) !== "upgrade") throw fail(400, "SUBSCRIPTION_PLAN_CHANGE_INVALID", "Select an eligible higher plan.");
  if (await History.exists({ role: "employer", account: accountId, executionPolicy: UPGRADE_POLICY, generation: state?.generation || 0, activationFingerprint, fromPlan: status.effectivePlan, status: "awaiting_payment" }).session(session)) throw fail(409, "SUBSCRIPTION_CHANGE_PENDING", "An upgrade checkout already exists. Refresh to resume it.");
  return { evidence, status, activationFingerprint };
}

export async function employerUpgradeOptions(accountId, context) {
  const history = await History.findOne({ role: "employer", account: accountId, executionPolicy: UPGRADE_POLICY,
    activationFingerprint: context.activationFingerprint, fromPlan: context.currentPlan, status: { $in: ["awaiting_payment", "failed"] } }).sort({ requestedAt: -1, _id: -1 }).lean();
  let checkoutUrl = null;
  let canRecoverCheckout = false;
  if (history?.status === "awaiting_payment") {
    const payment = await EmployerPayment.findOne({ _id: history.payment, employer: accountId, "metadata.upgradeRequest": history._id }).select("metadata provider providerCheckoutId").lean();
    canRecoverCheckout = payment?.provider === "bachs" && !payment.providerCheckoutId &&
      ["initializing", "unconfirmed"].includes(payment.metadata?.checkoutState);
    if (payment?.metadata?.checkoutState === "ready") checkoutUrl = payment.metadata.checkoutUrl;
  }
  return { upgradePlans: eligible({ status: context.currentStatus, reason: context.currentReason })
    ? EMPLOYER_PLAN_ORDER.filter(plan => employerPlanAction(context.currentPlan, plan) === "upgrade") : [],
  upgradeRequest: employerPlanRequestDto(history), upgradeCheckoutUrl: checkoutUrl, canRecoverCheckout };
}

// Authenticated Employer principal and server pricing only. Never called by Admin routes.

export async function initiateEmployerUpgrade({
  authenticatedUser,
  plan,
  requestId,
  selected,
  price,
  ...unsupported
}) {
  const accountId = String(authenticatedUser?._id || "").toLowerCase();

  if (
    authenticatedUser?.role !== "employer" ||
    !/^[a-f\d]{24}$/.test(accountId)
  ) {
    throw fail(
      403,
      "SUBSCRIPTION_UPGRADE_NOT_ALLOWED",
      "Only the authenticated Employer can initiate an upgrade."
    );
  }

  if (
    Object.keys(unsupported).length ||
    !PLAN_REQUEST_ID.test(requestId || "") ||
    !EMPLOYER_PLAN_ORDER.includes(plan) ||
    !selected
  ) {
    throw fail(
      400,
      "SUBSCRIPTION_REQUEST_INVALID",
      "A requested plan, request UUID and preview are required."
    );
  }

  if (
    !price ||
    !Number.isFinite(price.amount) ||
    price.amount <= 0 ||
    !/^[A-Z]{3}$/.test(price.currency)
  ) {
    throw fail(
      503,
      "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
      "Payment configuration is unavailable."
    );
  }

  requestId = requestId.toLowerCase();

  const id = employerPlanRequestKey(accountId, requestId);
  const requestFingerprint = planRequestHash([
    UPGRADE_POLICY,
    accountId,
    "employer",
    accountId,
    plan,
  ]);

  return withSubscriptionLifecycleTransaction(
    "employer",
    accountId,
    async ({ Payment, account, state, session }) => {
      if (
        account.accountStatus !== "active" ||
        !account.isVerified
      ) {
        throw fail(
          403,
          "SUBSCRIPTION_CHECKOUT_DENIED",
          "An active verified Employer is required."
        );
      }

      const prior = await History.findById(id)
        .session(session)
        .lean();

      if (prior) {
        if (
          prior.executionPolicy !== UPGRADE_POLICY ||
          prior.requestFingerprint !== requestFingerprint ||
          String(prior.account) !== accountId ||
          String(prior.requestedBy) !== accountId
        ) {
          throw fail(
            409,
            "SUBSCRIPTION_REQUEST_CONFLICT",
            "This request ID belongs to another action."
          );
        }

        const payment = prior.payment
          ? await Payment.findOne({
              _id: prior.payment,
              employer: accountId,
              "metadata.upgradeRequest": id,
            })
              .session(session)
              .lean()
          : null;

        if (prior.payment && !payment) {
          throw fail(
            409,
            "SUBSCRIPTION_EVIDENCE_UNAVAILABLE",
            "The checkout payment could not be confirmed."
          );
        }

        if (payment && prior.status === "awaiting_payment") {
          await requireNoUnresolvedSubscriptionPayment({
            role: "employer", accountId, Payment, state, session, exceptPaymentId: payment._id,
          });
        }
        const evidence = await loadSubscriptionEvidence({
          role: "employer",
          accountId,
          session,
        });

        const current = subscriptionStatusFromEvidence(
          evidence,
          { role: "employer" }
        );

        const stale = prior.status !== "applied" && (
          prior.generation !== (state.generation || 0) ||
          (
            payment &&
            String(state.pendingPayment || "") !== String(payment._id)
          ) ||
          prior.fromPlan !== current.effectivePlan ||
          prior.activationFingerprint !== employerRequestActivation(
            evidence.subscription,
            state,
            accountId
          ) ||
          (
            prior.providerUpgrade &&
            (
              evidence.subscription?.provider !== "bachs" ||
              evidence.subscription?.providerSubscriptionId !==
                prior.providerUpgrade.subscriptionId
            )
          )
        );

        return {
          created: false,
          request: prior,
          payment,
          stale,
          provider: prior.providerUpgrade
            ? "bachs"
            : payment?.provider || null,
        };
      }

      const {
        evidence,
        status,
        activationFingerprint,
      } = await checkNewEmployerUpgrade({
        accountId,
        plan,
        selected,
        state,
        session,
      });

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
        throw fail(
          409,
          "SUBSCRIPTION_DISCOUNT_CHECKOUT_PENDING",
          "Resume your existing discounted checkout before starting another payment."
        );
      }

      await requireNoUnresolvedSubscriptionPayment({ role: "employer", accountId, Payment, state, session });

      const sourceSubscription = evidence.subscription;

      const activeStandardBachs =
        sourceSubscription?.provider === "bachs" && !sourceSubscription.introOfferRef &&
        sourceSubscription.status === "active" &&
        status.status === "active";

      if (
        sourceSubscription?.provider === "bachs" && !sourceSubscription.introOfferRef &&
        (
          sourceSubscription.status === "past_due" ||
          status.status === "unpaid"
        )
      ) {
        throw fail(
          409,
          "SUBSCRIPTION_UPGRADE_BILLING_UNRESOLVED",
          "Resolve the existing Bachs subscription payment before upgrading."
        );
      }

      if (
        activeStandardBachs &&
        (
          typeof sourceSubscription.providerSubscriptionId !== "string" ||
          !sourceSubscription.providerSubscriptionId.trim() ||
          typeof sourceSubscription.providerCustomerId !== "string" ||
          !sourceSubscription.providerCustomerId.trim() ||
          typeof sourceSubscription.providerProductId !== "string" ||
          !sourceSubscription.providerProductId.trim()
        )
      ) {
        throw fail(
          409,
          "SUBSCRIPTION_EVIDENCE_UNAVAILABLE",
          "The existing Bachs subscription identifiers could not be confirmed."
        );
      }

      const provider = activeStandardBachs
        ? "bachs"
        : sourceSubscription?.provider === "flutterwave" &&
            status.status === "active"
          ? "flutterwave"
          : getActiveSubscriptionPaymentProvider();

      if (
        provider === "flutterwave" &&
        (
          !Number.isSafeInteger(price.paymentPlanId) ||
          price.paymentPlanId <= 0
        )
      ) {
        throw fail(
          503,
          "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
          "Flutterwave employer payment plan is not configured."
        );
      }

      if (
        provider === "bachs" &&
        (
          typeof price.bachsProductId !== "string" ||
          !price.bachsProductId.trim() ||
          price.bachsProductId.length > 64
        )
      ) {
        throw fail(
          503,
          "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
          "Bachs employer product is not configured."
        );
      }

      if (activeStandardBachs && !await Payment.exists({
        _id: evidence.payment?._id, employer: accountId, provider: "bachs", type: "subscription",
        status: "successful", activationOutcome: "activated", providerCheckoutId: { $type: "string", $ne: "" },
        "metadata.bachsSubscriptionId": sourceSubscription.providerSubscriptionId,
        "metadata.bachsCustomerId": sourceSubscription.providerCustomerId,
        "metadata.providerProductId": sourceSubscription.providerProductId,
      }).session(session)) {
        throw fail(409, "SUBSCRIPTION_EVIDENCE_UNAVAILABLE", "Refresh your plan to confirm the existing Bachs payment before upgrading.");
      }
      if (await Payment.exists({ employer: accountId, "metadata.previousBachsAgreement.status": "pending" }).session(session)) {
        throw fail(409, "SUBSCRIPTION_UPGRADE_BILLING_UNRESOLVED", "The previous subscription is still being reconciled. Try again after its billing is confirmed.");
      }

      const now = new Date();
      const paymentId = new Payment()._id;
      const txRef = `QND-EMP-UP-${accountId}-${crypto.randomUUID()}`;
      const providerMetadata = provider === "bachs"
        ? { providerProductId: price.bachsProductId }
        : { paymentPlanId: price.paymentPlanId };
      const [payment] = await Payment.create([{
        _id: paymentId,
        employer: accountId,
        plan,
        provider,
        txRef,
        amount: price.amount,
        currency: price.currency,
        type: "subscription",
        status: "pending",
        activationGeneration: state.generation || 0,
        metadata: {
          employerId: accountId,
          plan,
          ...providerMetadata,
          upgradeRequest: id,
          checkoutState: "initializing",
        },
      }], { session });

      const [request] = await History.create(
        [{
          _id: id,
          requestVersion: 2,
          executionPolicy: UPGRADE_POLICY,
          role: "employer",
          account: accountId,
          actorRole: "employer",
          requestedBy: accountId,
          requestId,
          requestFingerprint,
          fromPlan: status.effectivePlan,
          toPlan: plan,
          actionType: "upgrade",
          status: "awaiting_payment",
          outcome: "awaiting_payment",
          requestedAt: now,
          actualEffectiveAt: null,
          scheduledEffectiveAt: null,
          generation: state.generation || 0,
          activationFingerprint,
          payment: paymentId,
          ...(evidence.subscription
            ? {
                subscription: evidence.subscription._id,
                lastTxRef: evidence.subscription.lastTxRef,
                lastTransactionId: evidence.subscription.lastTransactionId,
                sourcePeriodStart: evidence.subscription.currentPeriodStart,
                sourcePeriodEnd: evidence.subscription.currentPeriodEnd,
              }
            : {}),
          ...(evidence.payment
            ? { sourcePayment: evidence.payment._id }
            : {}),
        }],
        { session }
      );

      await Lifecycle.updateOne(
        { _id: state._id },
        { $set: { pendingPayment: paymentId } },
        { session }
      );

      return {
        created: true,
        request: request.toObject(),
        payment: payment.toObject(),
        provider,
      };
    }
  );
}


const bachsProductIdFromSubscription = subscription =>
  subscription?.product?.id ||
  subscription?.items?.[0]?.product?.id ||
  null;

const bachsAmountInMinor = value => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0
    ? Math.round((amount + Number.EPSILON) * 100)
    : null;
};

function matchesBachsUpgradeTarget(subscription, operation, plan) {
  const expected = EMPLOYER_PLANS[plan];
  const expectedMinor = bachsAmountInMinor(expected?.amount);

  return Boolean(
    subscription &&
    expected &&
    typeof operation?.customerId === "string" &&
    operation.customerId.trim() &&
    typeof subscription.customer?.customer_id === "string" &&
    subscription.customer.customer_id === operation.customerId &&
    subscription.id === operation.subscriptionId &&
    bachsProductIdFromSubscription(subscription) === operation.toProductId &&
    subscription.currency === expected.currency &&
    bachsAmountInMinor(subscription.amount) === expectedMinor &&
    subscription.billing_cycle?.interval === "month" &&
    Number(subscription.billing_cycle?.frequency) === 1 &&
    Number(subscription.quantity) === 1
  );
}

async function persistBachsUpgradeState(accountId, historyId, patch, rejected = false) {
  return withSubscriptionLifecycleTransaction(
    "employer",
    accountId,
    async ({ session }) => {
      const request = await History.findOne({
        _id: historyId,
        role: "employer",
        account: accountId,
        executionPolicy: UPGRADE_POLICY,
      }).session(session);

      if (!request?.providerUpgrade) {
        throw fail(
          409,
          "SUBSCRIPTION_EVIDENCE_UNAVAILABLE",
          "Bachs upgrade operation could not be found."
        );
      }

      Object.assign(request.providerUpgrade, patch);

      if (rejected) {
        request.status = "failed";
        request.outcome = "failed";
        request.outcomeReason =
          "Bachs rejected the subscription upgrade request.";
      }

      await request.save({ session });

      return request.toObject();
    }
  );
}

export async function executeBachsEmployerUpgrade({
  accountId,
  requestId,
}) {
  accountId = String(accountId || "").toLowerCase();
  requestId = String(requestId || "").toLowerCase();

  if (
    !/^[a-f\d]{24}$/.test(accountId) ||
    !PLAN_REQUEST_ID.test(requestId)
  ) {
    throw fail(
      400,
      "SUBSCRIPTION_REQUEST_INVALID",
      "A valid employer account and upgrade request are required."
    );
  }

  const historyId = employerPlanRequestKey(accountId, requestId);

  const claim = await withSubscriptionLifecycleTransaction(
    "employer",
    accountId,
    async ({ session }) => {
      const request = await History.findOne({
        _id: historyId,
        role: "employer",
        account: accountId,
        requestId,
        executionPolicy: UPGRADE_POLICY,
      }).session(session);

      if (!request?.providerUpgrade) {
        throw fail(
          409,
          "SUBSCRIPTION_UPGRADE_PROVIDER_MISMATCH",
          "This request is not a Bachs subscription upgrade."
        );
      }

      if (request.status === "applied") {
        return { state: "applied" };
      }

      if (request.status !== "awaiting_payment") {
        throw fail(
          409,
          "SUBSCRIPTION_UPGRADE_NOT_PENDING",
          "This upgrade request is no longer pending."
        );
      }

      const operation = request.providerUpgrade;

      if (operation.requestStatus === "accepted") {
        return { state: "accepted" };
      }

      if (operation.requestStatus === "rejected") {
        return { state: "rejected" };
      }

      const now = new Date();
      const startedAt = operation.requestStartedAt
        ? new Date(operation.requestStartedAt)
        : null;

      const age = startedAt
        ? now.getTime() - startedAt.getTime()
        : 0;

      if (
        operation.requestStatus === "submitting" &&
        age < 15_000
      ) {
        return { state: "in_progress" };
      }

      // Bachs caches successful PATCH responses for 24 hours.
      // Leave a safety margin before that cache expires.
      if (startedAt && age >= 23 * 60 * 60 * 1000) {
        return {
          state: "reconcile",
          operation: operation.toObject(),
          plan: request.toPlan,
        };
      }

      operation.requestStatus = "submitting";
      operation.requestStartedAt =
        operation.requestStartedAt || now;

      await request.save({ session });

      return {
        state: "submit",
        operation: operation.toObject(),
        plan: request.toPlan,
      };
    }
  );

  if (claim.state === "applied") {
    return {
      success: true,
      status: "applied",
      replayed: true,
    };
  }

  if (claim.state === "accepted") {
    return {
      success: true,
      status: "awaiting_payment",
      replayed: true,
    };
  }

  if (claim.state === "rejected") {
    throw fail(
      409,
      "SUBSCRIPTION_UPGRADE_PROVIDER_REJECTED",
      "Bachs rejected this upgrade request."
    );
  }

  if (claim.state === "in_progress") {
    return {
      success: true,
      status: "processing",
      replayed: true,
    };
  }

  if (claim.state === "reconcile") {
    let remote;

    try {
      remote = await getBachsSubscription(
        claim.operation.subscriptionId
      );
    } catch {
      throw fail(
        503,
        "SUBSCRIPTION_UPGRADE_UNCONFIRMED",
        "The Bachs upgrade outcome is uncertain. Reconcile the existing operation before retrying."
      );
    }

    if (
      matchesBachsUpgradeTarget(
        remote,
        claim.operation,
        claim.plan
      )
    ) {
      await persistBachsUpgradeState(
        accountId,
        historyId,
        {
          requestStatus: "accepted",
          requestRespondedAt: new Date(),
        }
      );

      return {
        success: true,
        status: "awaiting_payment",
        replayed: true,
        reconciled: true,
      };
    }

    throw fail(
      503,
      "SUBSCRIPTION_UPGRADE_UNCONFIRMED",
      "The original Bachs upgrade cannot be safely resubmitted. Support reconciliation is required."
    );
  }

  try {
    const updated = await updateBachsSubscriptionPlan(
      claim.operation.subscriptionId,
      claim.operation.toProductId,
      {
        idempotencyKey: claim.operation.idempotencyKey,
      }
    );

    if (
      !matchesBachsUpgradeTarget(
        updated,
        claim.operation,
        claim.plan
      )
    ) {
      await persistBachsUpgradeState(
        accountId,
        historyId,
        { requestStatus: "unconfirmed" }
      );

      throw fail(
        503,
        "SUBSCRIPTION_UPGRADE_UNCONFIRMED",
        "Bachs returned an unexpected subscription state. The upgrade requires reconciliation."
      );
    }

    await persistBachsUpgradeState(
      accountId,
      historyId,
      {
        requestStatus: "accepted",
        requestRespondedAt: new Date(),
      }
    );

    return {
      success: true,
      status: "awaiting_payment",
      requestId,
    };
  } catch (error) {
    if (error.code === "SUBSCRIPTION_UPGRADE_UNCONFIRMED") {
      throw error;
    }

    if (error.code === "BACHS_CONFIGURATION_ERROR") {
      await persistBachsUpgradeState(
        accountId,
        historyId,
        {
          requestStatus: "prepared",
          requestStartedAt: null,
        }
      ).catch(() => {});

      throw fail(
        503,
        "BACHS_CONFIGURATION_ERROR",
        "Bachs payment configuration is unavailable."
      );
    }

    const status = error.response?.status;
    const rejected = [400, 401, 403, 404, 422].includes(status);

    await persistBachsUpgradeState(
      accountId,
      historyId,
      {
        requestStatus: rejected ? "rejected" : "unconfirmed",
      },
      rejected
    ).catch(() => {});

    throw fail(
      rejected ? 422 : 503,
      rejected
        ? "SUBSCRIPTION_UPGRADE_PROVIDER_REJECTED"
        : "SUBSCRIPTION_UPGRADE_UNCONFIRMED",
      rejected
        ? "Bachs rejected the subscription upgrade."
        : "The Bachs upgrade outcome is uncertain. Reconcile the original request before retrying."
    );
  }
}


export async function completeEmployerUpgradeCheckout({
  accountId,
  paymentId,
  checkoutUrl,
  providerCheckoutId,
  checkoutExpiresAt,
  uncertain = false,
}) {
  return withSubscriptionLifecycleTransaction(
    "employer",
    accountId,
    async ({ Payment, state, session }) => {
      const payment = await Payment.findOne({
        _id: paymentId,
        employer: accountId,
      }).session(session);

      if (!payment?.metadata?.upgradeRequest) {
        throw fail(
          409,
          "SUBSCRIPTION_EVIDENCE_UNAVAILABLE",
          "Upgrade checkout not found."
        );
      }

      if (providerCheckoutId !== undefined) {
        if (
          payment.provider !== "bachs" ||
          typeof providerCheckoutId !== "string" ||
          !providerCheckoutId.trim()
        ) {
          throw fail(
            409,
            "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
            "The Bachs checkout ID is invalid."
          );
        }

        if (
          payment.providerCheckoutId &&
          String(payment.providerCheckoutId) !== providerCheckoutId
        ) {
          throw fail(
            409,
            "SUBSCRIPTION_CHECKOUT_CONFLICT",
            "A different provider checkout is already associated with this payment."
          );
        }

        payment.providerCheckoutId = providerCheckoutId;
      }

      const savedCheckoutUrl =
        checkoutUrl || payment.metadata.checkoutUrl;

      const checkoutUrlValid =
        typeof savedCheckoutUrl === "string" &&
        /^https:\/\//i.test(savedCheckoutUrl);

      const savedCheckoutId =
        providerCheckoutId || payment.providerCheckoutId;

      const ready =
        checkoutUrlValid &&
        (
          payment.provider !== "bachs" ||
          (
            typeof savedCheckoutId === "string" &&
            savedCheckoutId.trim().length > 0
          )
        );

      payment.metadata = {
        ...(payment.metadata || {}),
        checkoutState: ready
          ? "ready"
          : uncertain
            ? "unconfirmed"
            : "initializing",
        ...(ready ? { checkoutUrl: savedCheckoutUrl } : {}),
        ...(ready && checkoutExpiresAt ? { checkoutExpiresAt, checkoutCardOnly: true } : {}),
      };

      await payment.save({ session });

      return {
        current:
          payment.activationGeneration === (state.generation || 0) &&
          String(state.pendingPayment || "") === String(paymentId),
      };
    }
  );
}
