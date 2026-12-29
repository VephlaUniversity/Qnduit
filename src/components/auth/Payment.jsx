import { hasTalentPublicAccess } from "../utils/talentEntitlements";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Check, ChevronLeft } from "lucide-react";
import { motion as Motion } from "framer-motion";
import axios from "axios";

import { API_BASE_URL } from "../utils/api";
import { useTalentSubscription } from "../hooks/useTalentSubscription";
import { usePlanAction } from "../hooks/usePlanAction";
import { formatCheckoutUsd, useCheckoutDiscount } from "../hooks/useCheckoutDiscount";
import { useDiscountPayment } from "../hooks/useDiscountPayment";
import CheckoutDiscount from "../subscriptions/CheckoutDiscount";

import PendingPaymentStatus from "../subscriptions/PendingPaymentStatus";
import { canResumePendingPayment, usePendingPayment } from "../hooks/usePendingPayment";
import { paymentProviderName } from "../utils/paymentProviderName";
import { useIntroOwner } from "../hooks/useSignupIntro";

export const Payment = () => {
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const plan = searchParams.get("plan") || "";
  const userType = searchParams.get("userType") || "employer";
  const validPlan = userType === "talent" ? plan === "public"
    : userType === "employer" && ["bronze", "silver", "platinum"].includes(plan);
  const planName = validPlan ? plan[0].toUpperCase() + plan.slice(1) : "";

  const navigate = useNavigate();
  const subscriptionState = useTalentSubscription(userType === "talent");
  const currentPlan = hasTalentPublicAccess(subscriptionState);
  const { state: handoff } = useLocation();
  const firstEmployerPurchase = userType === "employer" && handoff?.firstEmployerPurchase === true && handoff.plan === plan;
  const noChargePurchase = userType === "employer" && handoff?.noChargePurchase === true && handoff.plan === plan;
  const discountHandoff = firstEmployerPurchase || noChargePurchase;
  const discount = useCheckoutDiscount({ role: userType, plan, enabled: validPlan && !currentPlan,
    firstEmployerPurchase, initialCode: discountHandoff ? handoff.code : undefined });
  const blockedHandoff = discountHandoff && Boolean(discount.code) && !discount.quote;
  const fullPrice = discount.price.amount;
  const payment = useDiscountPayment(discount.owner, plan, firstEmployerPurchase);
  const owner = useIntroOwner(userType);
  const pendingPayment = usePendingPayment(owner, ({ status }) => {
    setError("");
    if (status === "successful") {
      navigate(userType === "talent" ? "/talent-dashboard/my-plan" : "/dashboard/packages", { replace: true });
      return;
    }
    void payment.refreshSaved();
    if (status === "duplicate" && userType === "talent") subscriptionState.refresh();
  });
  const { probe } = pendingPayment;
  useEffect(() => {
    if (["ready", "unknown"].includes(payment.phase)) return probe();
  }, [payment.phase, probe]);
  const earlierPayment = pendingPayment.state?.unresolved === true;
  const previous = pendingPayment.state;
  const differentPurchase = earlierPayment && previous?.plan && (previous.intro || previous.plan !== plan);
  const retryRef = earlierPayment && !differentPurchase ? previous?.retryRef : undefined;
  const canContinue = !earlierPayment || (differentPurchase ? previous?.canReplace : Boolean(retryRef));
  const verifiedClosed = previous?.status === "closed" && !previous.unresolved;
  const provider = paymentProviderName(earlierPayment
    ? pendingPayment.state.provider ?? (payment.attempt?.checkoutUrl ? "flutterwave" : undefined)
    : payment.attempt?.checkoutUrl ? "flutterwave" : discount.price.provider);
  const resumed = !differentPurchase && canResumePendingPayment(previous) ? previous : null;

  const anotherPlan = payment.entry && payment.entry.plan !== plan;
  const zero = discount.quote?.payableMinor === 0;
  const confirm = payment.phase === "confirm" && payment.attempt?.payableMinor >= 0;
  const grant = payment.attempt?.grant;
  const noCharge = zero || payment.attempt?.payableMinor === 0;
  const periodDate = value => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
  const redeemed = payment.phase === "redeemed";
  const confirmedGrant = redeemed && payment.attempt?.payableMinor === 0 && grant;
  const displayPlan = confirmedGrant ? payment.attempt.plan : resumed?.plan;
  const summaryPlan = displayPlan === "public" && confirmedGrant ? "Public Listing"
    : displayPlan ? displayPlan[0].toUpperCase() + displayPlan.slice(1) : planName;
  const blockedByTalentSubscription = userType === "talent" && (currentPlan || subscriptionState.loading || subscriptionState.error);
  const checkoutLabel = payment.busy ? "Checking checkout…"
    : payment.phase === "ready" ? "Resume checkout"
      : confirm ? payment.attempt.payableMinor === 0 ? "Confirm no-charge activation"
        : `Confirm and continue — ${formatCheckoutUsd(payment.attempt.payableMinor)}`
        : payment.phase === "retry_reserve" ? "Retry same reservation" : "Check checkout status";

  const validate = () => {
    if (!validPlan) {
      return "Please select a valid subscription plan.";
    }

    if (!discount.available) {
      return `Sign in with your ${userType === "talent" ? "Talent" : "Employer"} account to continue.`;
    }

    return "";
  };

  const handlePayment = async () => {
    if (userType === "talent") {
      if (subscriptionState.loading || subscriptionState.error) return;
      if (currentPlan) {
        navigate("/talent-dashboard/my-plan");
        return;
      }
    }
    const validationError = validate();

    if (validationError) {
      setError(validationError);
      return;
    }

    if (!canContinue || payment.blocksPayment() || blockedHandoff) return;
    if (retryRef) {
      pendingPayment.confirmReplacement();
      return;
    }
    if (discount.quote) {
      await payment.start(discount.quote);
      return;
    }
    if (!discount.canPay()) return;
    setError("");
    setLoading(true);

    try {
      const endpoint =
        userType === "talent"
          ? "/api/payments/create-checkout"
          : "/api/payments/employer/create-checkout";

      const response = await axios.post(
        `${API_BASE_URL}${endpoint}`,
        { plan, ...(userType === "talent" && { expectedMinor: fullPrice }) },
        {
          headers: {
            Authorization: `Bearer ${owner?.token}`,
          },
        }
      );

      if (!response.data?.success || !response.data?.checkoutUrl) {
        throw new Error(
          response.data?.message || "Unable to create payment checkout."
        );
      }

      window.location.assign(response.data.checkoutUrl);
    } catch (err) {
      if (["SUBSCRIPTION_PAYMENT_UNRESOLVED", "SUBSCRIPTION_CHECKOUT_UNCONFIRMED", "SUBSCRIPTION_DISCOUNT_CHECKOUT_PENDING",
        "SUBSCRIPTION_CHECKOUT_STALE"].includes(err.response?.data?.code)) pendingPayment.markUnresolved();

      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to start payment. Please try again."
      );

      setLoading(false);
    }
  };

  const { pending, submit } = usePlanAction(handlePayment);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0d0d0d] to-[#1a1a1a] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl">
        <Motion.button
          onClick={() => window.history.back()}
          className="flex items-center gap-2 text-white mb-8 hover:text-gray-300 transition"
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          <ChevronLeft className="w-5 h-5" />
          Previous Page
        </Motion.button>

        <Motion.div
          className="grid grid-cols-1 lg:grid-cols-2 gap-8 bg-white rounded-3xl overflow-hidden"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut", delay: 0.1 }}
        >
          {/* Order Summary */}
          <Motion.div
            className="bg-gray-50 p-8"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, ease: "easeOut", delay: 0.2 }}
          >
            <h2 className="text-2xl font-bold text-gray-900 mb-8">
              Order Summary
            </h2>

            <div className="space-y-4 pb-8 border-b border-gray-300">
              <div className="flex justify-between">
                <span className="text-gray-700">Subscription</span>
                <span className="text-gray-900 font-semibold">
                  {summaryPlan || "Invalid plan"}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-gray-700">{confirmedGrant ? "Access" : "Billing"}</span>
                <span className="text-gray-900 font-semibold">{resumed?.intro ? "48-hour Intro" : noCharge ? "One month" : "Monthly"}</span>
              </div>
              {confirmedGrant ? <div className="flex justify-between">
                <span className="text-gray-700">Total</span>
                <span className="font-semibold text-gray-900">{formatCheckoutUsd(payment.attempt.payableMinor)}</span>
              </div> : <div className="flex justify-between">
                <span className="text-gray-700">Payment provider</span>
                <span className="font-semibold text-gray-900">{noCharge && !earlierPayment ? "No payment required." : provider || "Checking provider…"}</span>
              </div>}
            </div>

            {!confirmedGrant && <div className="mt-8 text-gray-900">
              {resumed && Number.isFinite(resumed.amount)
                ? <p className="text-sm font-semibold">Saved checkout total {new Intl.NumberFormat("en", {
                  style: "currency", currency: resumed.currency,
                }).format(resumed.amount)}</p>
                : !earlierPayment && <CheckoutDiscount discount={discount} disabled={loading || pending} payment={{ ...payment, plan }} />}
            </div>}

            {!confirmedGrant && <div className="mt-8 p-4 bg-blue-50 rounded-lg">
              <p className="text-sm text-gray-600">
                <span className="font-semibold">{summaryPlan || "No plan selected"}</span>
                {resumed?.intro && Number.isInteger(resumed.renewalMinor) ? ` · Then $${(resumed.renewalMinor / 100).toFixed(2)} USD/month` : " - Monthly subscription"}
              </p>

              <p className="text-xs text-gray-500 mt-2">
                Account Type:{" "}
                <span className="capitalize">{userType}</span>
              </p>
            </div>}
          </Motion.div>

          {/* Payment Details */}
          <Motion.div
            className="p-8 flex flex-col justify-center text-gray-900"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, ease: "easeOut", delay: 0.2 }}
          >
            {confirmedGrant ? (
              <section aria-labelledby="grant-confirmation" className="space-y-5 rounded-xl border border-gray-200 p-5 sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-700">
                    <Check aria-hidden="true" className="size-4" />
                  </span>
                  <div>
                    <h2 id="grant-confirmation" className="text-lg font-semibold text-gray-900">{summaryPlan} activated</h2>
                    <p className="mt-1 text-sm leading-relaxed text-gray-600">
                      Access from {periodDate(grant.startsAt)} to {periodDate(grant.endsAt)} (UTC). No recurring billing.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={userType === "talent" ? "/talent-dashboard/my-plan" : "/dashboard/packages"}
                    className="inline-flex min-h-11 items-center justify-center rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white transition hover:bg-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900">
                    {userType === "talent" ? "View My Plan" : "View My Packages"}
                  </Link>
                  <button type="button" onClick={payment.dismissConfirmed} disabled={payment.busy}
                    className="min-h-11 rounded-lg px-4 text-sm font-medium text-gray-600 enabled:hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-not-allowed disabled:opacity-60">
                    Dismiss
                  </button>
                </div>
              </section>
            ) : <>
              <h2 className="text-2xl font-bold text-gray-900 mb-4">
                Secure Checkout
              </h2>

              {!earlierPayment && <p className="text-sm text-gray-600 mb-6">
                {noCharge ? "This discount covers one subscription period."
                    : provider ? `Continue to ${provider} to complete your payment securely.` : "Checking payment provider…"}
              </p>}

              {userType === "talent" && subscriptionState.error && <p role="alert" className="text-red-600 mb-4">{subscriptionState.error} <button type="button" onClick={subscriptionState.refresh}>Try again</button></p>}
              {error && (
                <div
                  role="alert"
                  className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm"
                >
                  {error}
                </div>
              )}

              <PendingPaymentStatus payment={pendingPayment} checkout differentPurchase={differentPurchase} />
              {payment.message && <p role="status" className="mb-3 text-sm text-gray-800">{payment.message}</p>}
              {!earlierPayment && payment.locked && !redeemed && <p role="status" className="mb-3 text-sm text-gray-800">
                {anotherPlan ? "You have a saved discounted checkout for another plan."
                  : confirm ? "Review the saved total above and confirm before continuing."
                    : payment.phase === "ready" ? "Your saved checkout link is ready to resume."
                        : "Use this saved attempt to check or resume checkout. A new payment won’t start automatically."}
              </p>}
              {!earlierPayment && payment.locked && (anotherPlan && !redeemed ? <Link
                className="font-semibold text-blue-700 underline"
                to={`/payment?userType=${encodeURIComponent(userType)}&plan=${encodeURIComponent(payment.entry.plan)}`}>
                Open saved checkout
              </Link> : redeemed ? <div className="space-y-2 text-sm">
                <p role="status">Payment confirmed.</p>
                <Link className="font-semibold text-blue-700 underline" to={userType === "talent" ? "/talent-dashboard/my-plan" : "/dashboard/packages"}>View My Plan</Link>
                <button type="button" onClick={payment.dismissConfirmed} disabled={payment.busy} className="ml-4 underline">Close saved checkout</button>
              </div> : <Motion.button type="button"
                disabled={payment.busy || ((confirm || payment.phase === "ready") && Boolean(blockedByTalentSubscription))}
                onClick={payment.phase === "ready" ? payment.resume : payment.action}
                className="min-h-11 w-full rounded-lg bg-gray-900 px-3 font-semibold text-white disabled:opacity-60">
                {checkoutLabel}
              </Motion.button>)}
              {canContinue && !payment.locked && <Motion.button
                type="button"
                onClick={() => submit(plan, "payNow")}
                disabled={loading || pending || pendingPayment.busy || payment.busy || discount.pending || blockedHandoff ||
                  (discount.available && discount.price.status !== "ready") || (userType === "talent" && subscriptionState.loading)}
                aria-busy={loading || pending || payment.busy}
                className="w-full bg-gray-900 text-white py-3 rounded-lg font-semibold hover:bg-gray-800 transition mt-2 disabled:opacity-60 disabled:cursor-not-allowed"
                whileTap={{ scale: loading ? 1 : 0.98 }}
              >
                {userType === "talent" && currentPlan ? "View My Plan" : loading ? "Connecting Payment Provider..."
                  : retryRef ? "Start New Checkout"
                    : verifiedClosed && (discount.quote?.payableMinor ?? fullPrice) != null
                    ? `Start New Checkout — ${formatCheckoutUsd(discount.quote?.payableMinor ?? fullPrice)}`
                    : zero ? "Activate subscription — $0.00"
                    : discount.quote ? `Continue to Payment — ${formatCheckoutUsd(discount.quote.payableMinor)}`
                      : !validPlan ? "Select a Valid Plan"
                        : fullPrice == null ? "Continue to Payment" : `Continue to Payment — ${formatCheckoutUsd(fullPrice)}`}
              </Motion.button>}

              {provider && (earlierPayment || !noCharge) && <p className="text-xs text-gray-500 text-center mt-6">
                Secure payment powered by {provider}
              </p>}
            </>}
          </Motion.div>
        </Motion.div>
      </div>
    </div>
  );
};

export default Payment;
