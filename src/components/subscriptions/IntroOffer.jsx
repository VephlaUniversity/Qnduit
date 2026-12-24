import { useState } from "react";
import { initialPrice, money } from "../hooks/useIntroOffer";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";
import { employerPlanName } from "../utils/employerSubscription";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";

const checkoutUrl = API_BASE_URL + "/api/payments/intro-checkout";
export function IntroAction({ offer, plan }) {
  const terms = offer.options[plan];
  if (!terms) return null;
  const days = terms.introHours / 24;
  const initial = initialPrice(terms);
  const talent = offer.role === "talent";
  return <div className="space-y-2" onClick={event => event.stopPropagation()}>
    <p className="text-sm leading-snug text-blue-100">
      {talent ? terms.summary ?? `Pay ${initial} today. Then ${offer.monthly(plan)}/month after ${days} days unless you cancel.`
        : terms.summary ?? `Get ${days} days of Platinum access for ${initial}`}
    </p>
    <button type="button" disabled={offer.blocked} onClick={event => offer.open(plan, event.currentTarget)}
      className="min-h-11 w-full rounded-full border border-blue-400 bg-blue-700 px-4 py-2 text-sm font-semibold text-white enabled:hover:bg-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:opacity-60">
      {`Start intro for ${initial}`}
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
        body: JSON.stringify({ accepted, retryRef: offer.retryRef, termsVersion: terms.version, renewalPlan: terms.renewalPlan, ...(offer.signup && { signup: true }) }),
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
        <DialogTitle>{talent ? "Public Listing Intro" : `${plan} Intro checkout`}</DialogTitle>
        <DialogDescription className="text-gray-300">
          {terms.summary ?? (talent ? `${initial} today for ${days} days of Public Listing. Then ${monthly}/month unless you cancel.`
            : `${initial} today for ${days} days of Platinum access. Then ${monthly}/month for ${plan} unless you cancel.`)}
        </DialogDescription>
      </DialogHeader>
      {offer.retryRef && !expired && <p role="alert" className="text-sm text-gray-200">
        Your earlier checkout may still go through. You could be charged twice.
      </p>}
      {expired ? <p role="status" className="text-sm text-gray-300">The offer has ended. Close this window to continue to standard checkout.</p> : <form onSubmit={begin} className="space-y-3">
        <label className="flex items-start gap-3 text-sm leading-relaxed text-gray-200">
          <input type="checkbox" required checked={accepted} onChange={event => setAccepted(event.target.checked)}
            className="mt-1 size-4 shrink-0 accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300" />
          <span>{terms.authorization}</span>
        </label>
        <button type="submit" disabled={!accepted || pending || offer.blocked}
          className="min-h-11 w-full rounded-lg bg-blue-600 px-4 font-semibold text-white enabled:hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:bg-[#274779] disabled:text-blue-100">
          {pending ? "Opening checkout…" : talent || sandboxEmployer ? "Review checkout" : "Continue to card checkout"}
        </button>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </form>}
    </DialogContent>
  </Dialog>;
}
