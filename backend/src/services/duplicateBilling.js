import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";
import TalentSubscription from "../models/TalentSubscription.js";
import EmployerSubscription from "../models/EmployerSubscription.js";
import { cancelBachsTrialSubscription, findBachsSubscriptionsForCheckout, getBachsCheckoutSession, getBachsSubscription } from "../utils/bachs.js";

// This durable flag is committed with the losing payment. Never infer that
// billing stopped from a DELETE response or from local subscription state.
export async function reconcileDuplicateBilling(role, paymentId) {
  if (!["talent", "employer"].includes(role)) throw Error("Unknown billing role");
  const Payment = role === "talent" ? TalentPayment : EmployerPayment;
  const filter = { _id: paymentId, provider: "bachs", status: "successful", activationOutcome: "duplicate_checkout", "metadata.duplicateBilling": "pending" };
  const payment = await Payment.findOne(filter).lean();
  if (!payment) return;
  try {
    const root = payment.metadata?.retryRoot;
    if (!root || !payment[role]) throw Error("missing retry ownership");
    const winners = await Payment.find({ [role]: payment[role], provider: "bachs", type: payment.type,
      plan: payment.plan, status: "successful", activationOutcome: "activated", "metadata.retryRoot": root,
    }).limit(2).lean();
    const checkoutId = payment.providerCheckoutId;
    if (winners.length !== 1 || !winners[0].providerCheckoutId || winners[0].providerCheckoutId === checkoutId ||
        winners[0].txRef === payment.txRef) throw Error("missing distinct winner");
    if (!checkoutId) throw Error("missing checkout");
    const checkout = await getBachsCheckoutSession(checkoutId);
    const customer = checkout.customer?.customer_id ?? checkout.customer?.id;
    if (!customer || checkout.checkout_id !== checkoutId || checkout.reference !== payment.txRef ||
        checkout.status !== "completed") throw Error("unverified duplicate checkout");
    let id = payment.metadata.bachsSubscriptionId ?? checkout.subscription?.subscription_id ?? checkout.subscription?.id;
    if (!id) {
      const matches = await findBachsSubscriptionsForCheckout(customer, checkoutId);
      if (matches.length !== 1) throw Error("subscription lookup ambiguous");
      id = matches[0].subscription_id ?? matches[0].id;
    }
    const belongs = sub => (sub?.id ?? sub?.subscription_id) === id &&
      sub?.customer?.customer_id === customer && sub.metadata?.checkout_id === checkoutId;
    if (!id || id === winners[0].metadata?.bachsSubscriptionId || !belongs(await getBachsSubscription(id)) ||
        await TalentSubscription.exists({ providerSubscriptionId: id }) ||
        await EmployerSubscription.exists({ providerSubscriptionId: id })) throw Error("subscription ownership conflict");
    const saved = await Payment.updateOne({ ...filter, providerCheckoutId: checkoutId,
      "metadata.retryRoot": root, "metadata.bachsSubscriptionId": { $in: [null, id] } },
      { $set: { "metadata.bachsSubscriptionId": id } });
    if (!saved.matchedCount) return;
    await cancelBachsTrialSubscription(id);
    const verified = await getBachsSubscription(id);
    if (!belongs(verified) || (verified.status !== "canceled" && verified.cancel_at_period_end !== true))
      throw Error("stop not confirmed");
    await Payment.updateOne(filter, { $set: {
      "metadata.duplicateBilling": verified.status === "canceled" ? "canceled" : "cancel_at_period_end",
      "metadata.billingVerifiedAt": new Date(),
    } });
  } catch {
    console.error("Duplicate Bachs billing requires reconciliation", role, String(paymentId));
    await Payment.updateOne(filter, { $set: { "metadata.billingRetryAt": new Date(Date.now() + 300000) } });
  }
}

export function startDuplicateBillingRecovery() {
  let running = false;
  async function recover() {
    if (running) return;
    running = true;
    try {
      for (const [role, Payment] of [["talent", TalentPayment], ["employer", EmployerPayment]]) {
        const rows = await Payment.find({ provider: "bachs", "metadata.duplicateBilling": "pending",
          $or: [{ "metadata.billingRetryAt": null }, { "metadata.billingRetryAt": { $lte: new Date() } }],
        }).select("_id").limit(10).lean();
        for (const row of rows) await reconcileDuplicateBilling(role, row._id);
      }
    } catch {
      console.error("Duplicate Bachs billing recovery failed");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(recover, 60000);
  timer.unref();
  return () => clearInterval(timer);
}
