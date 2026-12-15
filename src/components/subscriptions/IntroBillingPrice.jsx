import { employerPlanName } from "../utils/employerSubscription";
import { formatSubscriptionTimestamp } from "../utils/subscriptionDates";

export default function IntroBillingPrice({ billing, introActive, showRenewalPlan = false }) {
  const money = new Intl.NumberFormat("en", { style: "currency", currency: billing.currency });
  const format = minor => money.format(minor / 100);
  const freeTrial = billing.phase === "intro" && billing.priceMinor === 0;
  return <>
    <span className="text-3xl font-bold text-white">{freeTrial ? "Free trial" : `${format(billing.priceMinor)} ${billing.currency}`}</span>{" "}
    <span className="ml-2 text-gray-300">
      {billing.phase === "intro" ? `for ${billing.introHours / 24} days` : "per month"}
    </span>
    {billing.processingFeeMayApply && <p className="text-sm">Bachs may add a processing fee to each renewal.</p>}
    {billing.requiresFreshConsent && <p className="text-sm">Renewal is paused until you accept updated billing terms.</p>}
    {billing.nextBillingAt && (introActive || billing.phase === "monthly") && <div className="mt-2 space-y-1 text-sm text-gray-300">
      {introActive && <p>{showRenewalPlan && <>Next plan: {employerPlanName(billing.renewalPlan)} · </>}
        Then {format(billing.renewalMinor)} {billing.currency} per month
      </p>}
      <p>{showRenewalPlan ? "First billing date" : "Next billing date"}: {formatSubscriptionTimestamp(billing.nextBillingAt, undefined, { compact: true })} WAT</p>
    </div>}
  </>;
}
