import PendingPaymentStatus from "../subscriptions/PendingPaymentStatus";
import { usePendingPayment } from "../hooks/usePendingPayment";
import { useIntroOwner, useSignupIntro } from "../hooks/useSignupIntro";
import IntroBillingPrice from "../subscriptions/IntroBillingPrice";
import { useEffect, useRef } from "react";
import { useEmployerSubscription } from "../hooks/useEmployerSubscription";
import { useEmployerPlanRequest } from "../hooks/useEmployerPlanRequest";
import EmployerPlanRequests from "./EmployerPlanRequests";
import { employerPlanName } from "../utils/employerSubscription";
import { formatSubscriptionTimestamp, subscriptionStatusLabel } from "../utils/subscriptionDates";
import SubscriptionDates from "../subscriptions/SubscriptionDates";
import UserSubscriptionCancellation from "../subscriptions/UserSubscriptionCancellation";

export const MyPackages = () => {
  const requests = useEmployerPlanRequest();
  const refreshButton = useRef(null);
  const { data, loading, error, refresh, refreshAfterChange } = useEmployerSubscription(requests.refresh, requests.waitForSubmission);
  const owner = useIntroOwner("employer");
  const intro = useSignupIntro("employer", owner, true, { signup: false, refresh: refreshAfterChange });
  const pendingPayment = usePendingPayment(owner, refreshAfterChange);
  async function refreshPlan() {
    if (pendingPayment.state?.unresolved) return refresh();
    await pendingPayment.refresh(undefined, { identityOnly: true });
    return refresh();
  }
  const status = data?.subscriptionStatus, subscription = data?.subscription;
  const currentPlan = status?.effectivePlan;
  const graceEndsAt = status?.graceEndsAt;
  useEffect(() => {
    if (!graceEndsAt) return;
    const deadline = Date.parse(graceEndsAt);
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(refreshAfterChange, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [graceEndsAt, refreshAfterChange]);
  return <div className="p-4 md:p-6 lg:p-8">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold text-white">My Packages</h1>
      <button ref={refreshButton} type="button" onClick={refreshPlan} disabled={loading || pendingPayment.busy || requests.result.status === "sending"} className="rounded border border-blue-500 px-4 py-2 text-blue-400 disabled:opacity-50">Refresh plan</button>
    </div>
    <PendingPaymentStatus payment={pendingPayment} />
      {intro.notice && <p role="status" className="mb-5 text-sm text-gray-300">{intro.notice}</p>}
    {loading && <p role="status" className="mb-6 text-gray-400">{data ? "Refreshing your plan…" : "Loading your plan…"}</p>}
    {error && <div role="alert" className="mb-6 rounded border border-red-500/30 p-4 text-red-400"><p>{error}</p>{data && <p>Previously loaded plan details may be out of date.</p>}<button type="button" onClick={refresh} className="mt-2 underline">Try again</button></div>}
    {data && <section aria-label="Current subscription" className="mb-4 rounded-lg border border-white/10 bg-[#1A1A1E] p-4 sm:px-5 text-white">
      <div className="flex flex-wrap items-center gap-2.5"><h2 className="text-lg font-semibold">{employerPlanName(currentPlan)}</h2>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.paidEligible ? "border-green-500/25 bg-green-500/10 text-green-400" : "border-white/15 bg-white/5 text-gray-300"}`}>{subscriptionStatusLabel(status.status)}</span>
      </div>
      {subscription && !status.paidEligible && <p className="mt-2 text-sm text-gray-400">Recorded plan: {employerPlanName(subscription.plan)}</p>}
      {status.reason === "successful_payment_not_linked" && <p>Successful payment evidence could not be linked. Contact Support if you have paid.</p>}
      {!status.paidEligible && subscription?.status === "active" && <p>The recorded subscription is still marked active. Contact Support to reconcile it before making another plan selection.</p>}
      {data.unpaidSelection && <p>Unpaid selection: {employerPlanName(data.unpaidSelection)}. This does not activate paid access.</p>}
      {status.accessState === "intro" && status.introBilling?.nextBillingAt && <div className="mt-2">
        <p className="text-sm font-medium">Platinum trial access</p>
        <IntroBillingPrice billing={status.introBilling} introActive showRenewalPlan />
      </div>}
      {status.accessState === "intro" && !status.introBilling?.nextBillingAt && <p className="mt-2 text-sm font-medium">Platinum trial access</p>}
      {status.introBilling?.phase === "monthly" && status.introBilling.nextBillingAt && (
        <p className="mt-2 text-sm text-gray-300">
          Next billing date: {formatSubscriptionTimestamp(status.introBilling.nextBillingAt, undefined, { compact: true })} WAT
        </p>
      )}
      <SubscriptionDates subscription={subscription} compact />
      {(status.paidEligible || status.introRenewalManaged) && (
        <UserSubscriptionCancellation
          status={status}
          onCancelled={refreshAfterChange}
        />
      )}
      {status.cancellation.scheduled && status.paidEligible && <p>Cancellation is scheduled for the end of the paid period.</p>}
    </section>}
    {data && !error && <EmployerPlanRequests key={data.accountId} currentPlan={currentPlan} refresh={refresh} requests={requests} switchingPurchase={pendingPayment.state?.canSwitch} loading={loading} refreshButton={refreshButton}
      intro={currentPlan === "free" && { blocked: intro.blocked }} />}
  </div>;
};
export default MyPackages;
