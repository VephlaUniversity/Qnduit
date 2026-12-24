import { startDuplicateBillingRecovery } from "./services/duplicateBilling.js";
import { startAttachmentRecovery } from "./utils/messageAttachments/recovery.js";
import { introMerchantFor } from "./services/introProviders.js";
import { introMerchantReady } from "./services/introOffer.js";
import { startIntroRenewalWorker } from "./services/introRenewal.js";
import app from "./app.js";
import process from "node:process";
import { startNotificationReconciler } from "./services/notifications.js";
import { startSubscriptionConfirmationRecovery } from "./services/subscriptionConfirmation.js";

import { startDiscountReservationRecovery } from "./services/discountRelease.js";

const PORT = process.env.PORT || 5000;

const stopNotifications = startNotificationReconciler();
const stopAttachmentRecovery = startAttachmentRecovery();
const stopSubscriptionConfirmations = startSubscriptionConfirmationRecovery();
const stopDiscountReservations = startDiscountReservationRecovery();
const stopIntroRenewals = process.env.INTRO_RENEWAL_WORKER_DISABLED === "true" ? () => {} : startIntroRenewalWorker(
  () => app.locals.introOfferMerchant,
  (role, revised, provider) => introMerchantReady(introMerchantFor(app.locals.introOfferMerchant, provider), role, revised && role === "talent"),
);
const server = app.listen(PORT, () => {
  console.log(`🚀 Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});
server.on("close", startDuplicateBillingRecovery());
server.on("close", stopIntroRenewals);
server.on("close", stopNotifications);
server.on("close", stopAttachmentRecovery);
server.on("close", stopSubscriptionConfirmations);
server.on("close", stopDiscountReservations);
