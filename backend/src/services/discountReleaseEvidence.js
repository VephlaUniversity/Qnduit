import { matchesFlutterwaveRejection } from "./discountCheckoutGateway.js";
import { readFlutterwavePendingPayment } from "./pendingPaymentGateway.js";

export async function readDiscountReleaseEvidence(initialization, attemptId) {
  const { state, txRef, checkoutUrl, providerExpiresAt, cardOnly, rejection } = initialization;
  const verifiedRejection = state === "rejected" && !checkoutUrl &&
    matchesFlutterwaveRejection(rejection, txRef, attemptId);
  if (!verifiedRejection && !checkoutUrl) return null;

  const result = await readFlutterwavePendingPayment({
    txRef, checkoutUrl, expiresAt: providerExpiresAt, cardOnly: cardOnly === true, verifyRejection: verifiedRejection,
  });
  if (verifiedRejection && result.status === "unpaid") {
    return { txRef, cannotCollect: true, hasSuccessfulCharge: false, terminalState: "failed",
      evidenceId: `flutterwave:${rejection.reason}:${attemptId}` };
  }
  if (result.status !== "closed") return null;
  return { txRef, cannotCollect: true, hasSuccessfulCharge: false,
    terminalState: "expired", evidenceId: result.evidenceId };
}
