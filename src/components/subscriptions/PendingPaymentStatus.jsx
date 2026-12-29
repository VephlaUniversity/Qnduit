import { useEffect, useRef, useState } from "react";
import { useIntroOffer } from "../hooks/useIntroOffer";
import { IntroCheckout } from "./IntroOffer";
import { employerPlanName } from "../utils/employerSubscription";
import { formatCheckoutUsd } from "../hooks/useCheckoutDiscount";
import { paymentProviderName } from "../utils/paymentProviderName";

const messages = {
  none: "There is no earlier payment to resolve.",
  closed: "The provider confirmed the checkout is closed. You can start a new checkout when no other payment is pending.",
  duplicate: "Both checkouts succeeded. Your subscription was applied once. The extra payment needs review.",
  successful: "Payment verified. Your subscription has been refreshed.",
  open: "You have an unfinished checkout. Resume your payment or refresh to check its status.",
  processing: "Your payment is still processing.",
  unconfirmed: "Your earlier payment is still unresolved.",
  unavailable: "The provider could not confirm your payment status.",
};
const dashboardButton = "min-h-11 w-full sm:w-auto rounded-lg border border-gray-600 px-4 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-300 disabled:cursor-not-allowed disabled:opacity-60";
const checkoutButton = "min-h-11 w-full sm:w-auto rounded-lg border px-4 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-not-allowed disabled:opacity-60";

function RetryIntro({ state, busy, className }) {
  const offer = useIntroOffer(state.role, { blocked: busy, signup: false });
  const ready = offer.token === state.token && offer.options[state.renewalPlan];
  return <>
    <button type="button" className={className} disabled={busy || !ready}
      onClick={event => offer.open(state.renewalPlan, event.currentTarget)}>Start New Intro Checkout</button>
    {!ready && !offer.loading && <p>Current Intro terms are unavailable. Refresh before trying again.</p>}
    {ready && <IntroCheckout offer={{ ...offer, retryRef: state.retryRef }} />}
  </>;
}

export default function PendingPaymentStatus({ payment, checkout = false, differentPurchase = false }) {
  const { state, busy, refresh, resume } = payment;
  // Each refresh returns a new result, even when it keeps the same retryRef.
  const [confirmFor, setConfirmFor] = useState(null);
  const checked = useRef(null);
  const refreshedAtExpiry = useRef(null);
  const [now, setNow] = useState(Date.now);
  const expiry = state?.status === "open" ? Date.parse(state.expiresAt) : NaN;
  const seconds = Math.max(0, Math.ceil((expiry - now) / 1000));

  useEffect(() => {
    if (!checkout || busy || state?.status || !state?.canResume || checked.current === state.resumeRef) return;
    checked.current = state.resumeRef;
    void refresh();
  }, [busy, checkout, refresh, state]);

  useEffect(() => {
    if (!checkout || !Number.isFinite(expiry)) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= expiry) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [checkout, expiry]);

  useEffect(() => {
    if (!checkout || busy || seconds !== 0 || !state?.resumeRef || refreshedAtExpiry.current === state.resumeRef) return;
    refreshedAtExpiry.current = state.resumeRef;
    void refresh();
  }, [busy, checkout, refresh, seconds, state?.resumeRef]);

  if (!state?.unresolved && !state?.status) return null;

  const settled = ["successful", "duplicate", "none"].includes(state.status);
  const pending = state.unresolved && !settled;
  const resumable = pending && (state.canResume || (state.status === "open" && Boolean(state.checkoutUrl)));
  const showReplacement = !differentPurchase && pending && state.retryRef && ["open", "unconfirmed", "processing", "unavailable"].includes(state.status);
  const confirming = showReplacement && confirmFor === state;
  const provider = paymentProviderName(state.provider);
  const primary = checkout ? `${checkoutButton} border-transparent bg-gray-900 text-white enabled:hover:bg-gray-800`
    : `${dashboardButton} bg-gray-800 text-white enabled:hover:bg-gray-700`;
  const secondary = checkout ? `${checkoutButton} border-gray-300 bg-white text-gray-900 enabled:hover:bg-gray-50`
    : `${dashboardButton} bg-transparent text-gray-200 enabled:hover:bg-gray-800`;
  const message = resumable ? messages.open : state.status === "open" ? messages.unconfirmed : messages[state.status];
  const replacementStyle = resumable
    ? "min-h-8 font-semibold underline underline-offset-4 disabled:opacity-60" : secondary;
  const replacement = showReplacement && !confirming && (state.intro
    ? <RetryIntro key={state.retryRef} state={state} busy={busy} className={replacementStyle} />
    : <button type="button" disabled={busy} onClick={() => setConfirmFor(state)} className={replacementStyle}>
      Start New Checkout
    </button>);

  return <div className={`my-3 space-y-2 text-sm ${checkout ? "text-gray-700" : "text-gray-200"}`}>
    <div className="flex flex-wrap items-center gap-x-2">
      {differentPurchase && Number.isFinite(state.amount)
        ? <span>Previous checkout: {formatCheckoutUsd(Math.round(state.amount * 100))} {state.intro
          ? `Intro${state.renewalPlan ? `, then ${state.renewalPlan === "public" ? "Public Listing" : employerPlanName(state.renewalPlan)}` : ""}`
          : state.plan === "public" ? "Public Listing" : employerPlanName(state.plan)}.</span>
        : <span role="status">{message ?? "Refresh payment status to check your unfinished checkout."}</span>}
      {resumable && replacement}
    </div>
    {checkout && seconds > 0 && <p>Your previous checkout expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}.</p>}
    {differentPurchase && pending && ["processing", "unconfirmed", "unavailable"].includes(state.status) && <p role="status">{message}</p>}
    {pending && <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {resumable && <button type="button" onClick={resume} disabled={busy} className={primary}>
          Resume Checkout{provider && ` on ${provider}`}
        </button>}
        <button type="button" onClick={refresh} disabled={busy} className={secondary}>
          {busy ? "Checking payment…" : "Refresh Payment Status"}
        </button>
      </div>
      {(!resumable || confirming) && showReplacement && <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {confirming ? <>
            <p role="alert" className="w-full">Your earlier checkout may still go through. You could be charged twice.</p>
            {state.replacementMinor != null && <p className="w-full">New monthly price: ${(state.replacementMinor / 100).toFixed(2)} USD. Your earlier checkout was ${Number(state.amount).toFixed(2)} USD.</p>}
            <button type="button" disabled={busy} onClick={payment.restart} className={primary}>
              Continue to New Checkout · {state.currency} {(state.replacementMinor != null ? state.replacementMinor / 100 : Number(state.amount)).toFixed(2)}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmFor(null)} className={secondary}>Cancel</button>
          </> : replacement}
      </div>}
    </>}
  </div>;
}
