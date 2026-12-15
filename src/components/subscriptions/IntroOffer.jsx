import { useEffect, useRef, useState } from "react";
import { useIntroOwner } from "../hooks/useSignupIntro";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";
import { employerPlanName } from "../utils/employerSubscription";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";

const offerUrl = API_BASE_URL + "/api/payments/intro-offer";
const checkoutUrl = API_BASE_URL + "/api/payments/intro-checkout";
const money = (minor, currency, minimumFractionDigits = 2) =>
  new Intl.NumberFormat("en", { style: "currency", currency, minimumFractionDigits }).format(minor / 100);
const initialPrice = terms => money(terms.initialMinor, terms.currency, terms.role === "employer" ? 2 : 0);

export function useIntroOffer(role, settings) {
  const owner = useIntroOwner(role);
  const allowed = settings && owner && (!settings.expectedActor || owner.actor === settings.expectedActor);
  const token = allowed ? owner.token : null;
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    fetch(offerUrl, { headers: { Authorization: `Bearer ${token}` }, signal: request.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (request.signal.aborted) return;
        const terms = role === "talent" ? [data?.terms] : data?.renewalOptions ?? [];
        setResult({ token, options: data?.available
          ? Object.fromEntries(terms.filter(term => term?.authorization && term.role === role).map(term => [term.renewalPlan, term]))
          : {} });
      })
      .catch(() => { if (!request.signal.aborted) setResult({ token, options: {} }); });
    return () => request.abort();
  }, [token, role]);

  const options = token && token === result?.token ? result.options : {};
  return {
    options, role, token, blocked: settings?.blocked, signup: settings?.signup,
    loading: Boolean(token && token !== result?.token),
    selected: selection?.token === token ? options[selection.plan] : null,
    open: (plan, button) => {
      trigger.current = button;
      setSelection({ token, plan });
    },
    restoreFocus: () => trigger.current?.focus(),
    close: () => setSelection(null),
    initial: plan => initialPrice(options[plan]),
    monthly: plan => {
      const term = options[plan];
      return money(term.renewalMinor, term.currency);
    },
  };
}

export function IntroAction({ offer, plan }) {
  const terms = offer.options[plan];
  if (!terms) return null;
  const days = terms.introHours / 24;
  const initial = initialPrice(terms);
  const talent = offer.role === "talent";
  return <div className="space-y-2" onClick={event => event.stopPropagation()}>
    <p className="text-sm leading-snug text-blue-100">
      {talent ? terms.summary ?? `Card setup costs ${initial} today. Then ${offer.monthly(plan)}/month after ${days} days unless you cancel.`
        : terms.summary ?? `Get ${days} days of Platinum access for ${initial}`}
    </p>
    <button type="button" disabled={offer.blocked} onClick={event => offer.open(plan, event.currentTarget)}
      className="min-h-11 w-full rounded-full border border-blue-400 bg-blue-700 px-4 py-2 text-sm font-semibold text-white enabled:hover:bg-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:opacity-60">
      {talent ? `Start free ${days}-day trial` : `Start intro for ${initial}`}
    </button>
  </div>;
}

export function IntroCheckout({ offer, expired, onExpired }) {
  if (!offer.selected) return null;
  return <CheckoutDialog key={offer.selected.version + offer.selected.renewalPlan} offer={offer} terms={offer.selected} expired={expired} onExpired={onExpired} />;
}

function CheckoutDialog({ offer, terms, expired, onExpired }) {
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const talent = terms.role === "talent";
  const plan = talent ? "Public Listing" : employerPlanName(terms.renewalPlan);
  const days = terms.introHours / 24;
  const sandboxEmployer = ["intro-bachs-sandbox-usd-v1", "intro-bachs-sandbox-usd-v2"].includes(terms.version);
  const initial = initialPrice(terms);
  const monthly = money(terms.renewalMinor, terms.currency);

  async function begin(event) {
    event.preventDefault();
    if (!accepted || pending || offer.blocked || expired) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(checkoutUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${offer.token}` },
        body: JSON.stringify({ accepted, termsVersion: terms.version, renewalPlan: terms.renewalPlan, ...(offer.signup && { signup: true }) }),
      });
      const data = await response.json();
      if (!response.ok || !data.checkoutUrl) {
        if (data.code === "INTRO_OFFER_EXPIRED") onExpired?.();
        setError(data.message || "The intro checkout is unavailable. Please try again.");
        return;
      }
      if (browserSessions().some(owner => owner.token === offer.token)) window.location.assign(data.checkoutUrl);
    } catch {
      setError("The intro checkout could not be reached. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) offer.close(); }}>
    <DialogContent onCloseAutoFocus={event => { event.preventDefault(); offer.restoreFocus(); }} className="max-h-[85vh] overflow-y-auto border-[#5F8DD7]/35 bg-[#182232] p-5 text-white sm:p-6">
      <DialogHeader>
        <DialogTitle>{talent ? "Public Listing free trial" : `${plan} Intro checkout`}</DialogTitle>
        <DialogDescription className="text-gray-300">
          {terms.summary ?? (talent ? `${initial} today to set up your card for ${days} free days of Public Listing. Then ${monthly}/month unless you cancel.`
            : `${initial} today for ${days} days of Platinum access. Then ${monthly}/month for ${plan} unless you cancel.`)}
        </DialogDescription>
      </DialogHeader>
      {expired ? <p role="status" className="text-sm text-gray-300">The offer has ended. Close this window to continue to standard checkout.</p> : <form onSubmit={begin} className="space-y-3">
        <label className="flex items-start gap-3 text-sm leading-relaxed text-gray-200">
          <input type="checkbox" required checked={accepted} onChange={event => setAccepted(event.target.checked)}
            className="mt-1 size-4 shrink-0 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300" />
          <span>{terms.authorization}</span>
        </label>
        <button type="submit" disabled={!accepted || pending || offer.blocked}
          className="min-h-11 w-full rounded-lg bg-blue-600 px-4 font-semibold text-white enabled:hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:bg-[#274779] disabled:text-blue-100">
          {pending ? "Opening checkout…" : talent ? "Continue to card setup" : sandboxEmployer ? "Review checkout" : "Continue to card checkout"}
        </button>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </form>}
    </DialogContent>
  </Dialog>;
}
