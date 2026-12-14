import { paymentProviderName } from "../utils/paymentProviderName";

const messages = {
  none: "There is no earlier payment to resolve.",
  closed: "The provider confirmed the checkout is closed. You can start a new checkout when no other payment is pending.",
  successful: "Payment verified. Your subscription has been refreshed.",
  open: "Your earlier checkout is open and can be resumed.",
  processing: "The provider is still processing the earlier payment. Check again before starting another checkout.",
  unconfirmed: "The earlier payment remains unresolved. Check again before starting another checkout.",
  unavailable: "The provider could not confirm the payment status. Check again later.",
};
const dashboardButton = "min-h-11 rounded-lg border border-gray-600 px-4 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-300 disabled:cursor-not-allowed disabled:opacity-60";
const checkoutButton = "min-h-11 rounded-lg border px-4 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-not-allowed disabled:opacity-60";

export default function PendingPaymentStatus({ payment, checkout = false }) {
  const { state, busy, refresh, resume } = payment;
  if (!state?.unresolved && !state?.status) return null;
  const provider = paymentProviderName(state.provider);
  const refreshButton = state.unresolved && <button type="button" onClick={refresh} disabled={busy}
    className={checkout ? `${checkoutButton} border-gray-300 bg-white text-gray-900 enabled:hover:bg-gray-50` : `${dashboardButton} bg-transparent text-gray-200 enabled:hover:bg-gray-800`}>
    {busy ? "Refreshing payment status…" : "Refresh Payment Status"}
  </button>;
  const resumeButton = state.status === "open" && <button type="button" onClick={resume} disabled={busy}
    className={checkout ? `${checkoutButton} border-transparent bg-gray-900 text-white enabled:hover:bg-gray-800` : `${dashboardButton} bg-gray-800 text-white enabled:hover:bg-gray-700`}>
    Resume Checkout{provider && ` on ${provider}`}
  </button>;
  return <div className="my-3 space-y-2 text-sm">
    <p role="status">{messages[state.status] ?? "An earlier payment needs to be resolved."}</p>
    <div className="flex flex-wrap gap-2">{resumeButton}{refreshButton}</div>
  </div>;
}
