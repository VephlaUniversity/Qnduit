# Intro offer and renewal API

Both offers require an authenticated, verified first-time paid subscriber.
Prior verified subscriptions and previous Intro redemptions disqualify the
account. A verified provider card identity can redeem only once across roles
and accounts. Failed payments and complimentary grants are not prior paid
subscriptions.

- `GET /api/payments/intro-offer` returns `available: false` when ineligible
  or the merchant capability is disabled. Talent receives `terms` for
  two free days of Public Listing, followed by USD 1.99 monthly. Employer
  receives `renewalOptions` for Bronze, Silver and Platinum. All Employer
  options cost USD 0.99 upfront for 48 hours of Platinum. The first
  successful renewal activates the selected tier at the catalogue price
  disclosed in its option.
- `POST /api/payments/intro-checkout` accepts `accepted: true`, the
  displayed `termsVersion`, the chosen `renewalPlan` (required for
  Employer, defaults to `public` for Talent), and optional `signup: true`.
  Use the authorization text from that option. The server records the role,
  trial tier, selected renewal tier, prices, text and acceptance time. It
  returns a hosted `checkoutUrl`. Client-supplied amounts have no effect.
- `GET /api/payments/intro-checkout/status?ref=…` reports the authenticated
  owner's checkout return and can reverify a pending original reference.
  Revised callbacks include the `intro` reference on the originating signup
  page or plan dashboard and include `cancelled=1` when no ID was returned.
- `GET /api/payments/subscription` and `GET /api/payments/employer/subscription`
  expose the resolved access state and expiry. Eligible Intro-origin records
  also expose `introBilling` with price, renewal tier, consent status and
  next billing date where applicable.
- `POST /api/payments/intro-renewal/cancel` is idempotent. Access continues
  to the current Intro or paid-through boundary. The response reports
  `accessEndsAt` and whether a payment is already in flight. A verified
  charge that cannot apply after cancellation is recorded for review.

## Provider verification and settlement

`SUBSCRIPTION_PAYMENT_PROVIDER` selects Flutterwave or Bachs for a new
offer. The attempt stores its provider. Resume, callbacks and renewal
dispatch stay with that provider even if regular checkout changes over.
Previously created attempts without a provider are treated as Flutterwave.
The server loads provider adapters from backend configuration. Each
provider and role has a separate new-checkout switch. Renewals and signed
reconciliation use the stored provider and remain independent of both the
selector and the new-checkout switches.

- **Flutterwave** uses hosted card-only checkout and server transaction
  verification for Employer. Talent needs a merchant-approved hosted
  no-charge setup, server verification and retrieval of the resulting
  recurring agreement. The adapter uses that agreement or the card token
  from the original verified Employer payment for unattended USD charges.
  The worker verifies each charge by its original transaction reference.
  [Tokenization](https://developer.flutterwave.com/docs/recurring-payments/card-tokenization)
  and [verification](https://developer.flutterwave.com/docs/transaction-verification).
- **Bachs** uses save-card checkout in setup mode for Talent and a one-time
  USD card checkout for Employer. The callback and signed
  `checkout.completed` webhook verify the original checkout against the
  API. Employer additionally requires a matched paid receipt. The adapter
  requires a signed `payment_method.saved` event for the dedicated Bachs
  customer bound to the original Intro attempt. If the event includes a
  checkout ID it must match. A provider-confirmed fingerprint is required;
  absent or ambiguous card evidence cannot activate the offer. Renewals use the verified saved
  method and customer IDs and the reserved reference as the idempotency
  key. Settlement reads the payment by its charge ID and verifies the
  original reference, status, method, currency and amount. Signed
  `collection.succeeded` and `collection.failed` also reconcile renewals
  when the submit response was lost. A matching signed `checkout.expired`
  or a verified terminal unpaid checkout releases the checkout guard.
  [Saved cards](https://docs.bachs.io/guides/payments/charge-a-saved-card)
  and [payment retrieval](https://docs.bachs.io/api-reference/payments/get-payment).

The worker reserves one payment reference under the account lifecycle lock.
A lost response stays pending under the original reference. The worker and
callbacks share settlement and cannot extend the period twice. A successful
charge that cannot grant access is retained for reconciliation. QNDUIT
stores opaque Bachs agreement IDs and keyed card digests. Raw card details
are never stored.

The first charge is due at the verified 48-hour expiry. Verified renewal
sets a paid-through date one UTC calendar month later. A confirmed decline
opens a 12-hour retry window, with at most one retry at six hours for a
provider-classified retryable decline. A revised Employer's temporary
Platinum access ends at 48 hours even while the retry window is open. A
successful retry activates the selected tier. Talent and subsequent paid
Employer periods retain the existing deadline-based access grace. Bachs
Intro uses saved-card charges on QNDUIT's schedule. Regular Bachs
subscriptions retain the provider's native billing and retry schedule.

Old hosted links cannot be resumed as revised offers. Verified collections
from old unredeemed attempts are retained for reconciliation under the
original reference. Previously activated historical access and in-flight
renewal reconciliation are preserved. Previously paid Talent subscribers
with complete legacy monthly consent can continue their existing USD 5.99
schedule. Legacy consent cannot authorize the revised offer.

## Merchant sandbox verification before rollout

- **Both providers** need verified, stable card identity across customers.
  Verify that evidence is compatible across providers before allowing
  cross-provider redemption. Confirm exact buyer-paid USD totals, without
  fees or FX changing the consented charges. Establish recovery of
  timed-out and terminal charges, soft-decline classification and webhook
  delivery using the merchant sandbox.
- **Flutterwave** needs approved no-charge hosted setup for Talent and
  unattended USD tokenized renewals. Confirm whether the account accepts
  USD 0.99 and whether a subsequent charge can run without customer
  interaction. Verify the actual callback and requery evidence from that
  merchant account, including the merchant country used for tokenized charges.
- **Bachs** needs the saved-card and off-session permissions, working USD
  setup and paid-save checkout, and provider evidence linking the saved
  method to the original checkout. Confirm lookup after a lost charge
  response, or verified collection delivery with the charge ID. Subscribe
  to `payment_method.saved`, `checkout.completed`, `checkout.expired`, `collection.succeeded`
  and `collection.failed`. Live callbacks require public HTTPS URLs.
- The checked-in deployment template selects Bachs and leaves every Intro switch off.

Local tests use simulated provider HTTP responses and signed local Bachs
webhooks. They verify QNDUIT's provider routing, consented amounts,
activation, renewal and recovery logic. Merchant permissions and live
delivery remain outside that evidence.


## Railway backend variables

For Bachs, retain the deployed `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET` and
the four existing `BACHS_*_PRODUCT_ID` values. Preserve the existing
`BACKEND_URL` and `FRONTEND_URL` HTTPS values. Confirm exact USD buyer
charges, saved-card/off-session support and signed fingerprint delivery
before enabling the switches below.

```dotenv
SUBSCRIPTION_PAYMENT_PROVIDER=bachs
INTRO_CARD_IDENTITY_KEY=<64 hex characters, generated once and kept stable>
BACHS_INTRO_TALENT_ENABLED=true
BACHS_INTRO_EMPLOYER_ENABLED=true
BACHS_INTRO_TALENT_SETUP_CONFIRMED=true
BACHS_INTRO_RENEWALS_CONFIRMED=true
BACHS_INTRO_CARD_IDENTITY_CONFIRMED=true
BACHS_INTRO_FINGERPRINT_FIELD=card_fingerprint
BACHS_INTRO_RETRYABLE_DECLINE_CODES=<comma-separated merchant-verified codes>
FLUTTERWAVE_INTRO_TALENT_ENABLED=false
FLUTTERWAVE_INTRO_EMPLOYER_ENABLED=false
```

The fingerprint example assumes the merchant confirms that exact signed
event field. The supported paths are `card_fingerprint` and
`card.fingerprint`. Bachs's public saved-card example omits a fingerprint.
Keep the affected checkout switches off until Bachs confirms the field
and the activation evidence. Keep the decline-code variable empty until
codes are confirmed. Only those codes qualify for an automatic retry.

For a Flutterwave-only test, set `SUBSCRIPTION_PAYMENT_PROVIDER=flutterwave`.
Keep the existing `FLW_SECRET_KEY`, `FLW_SECRET_HASH` and
`FLW_*_PLAN_ID` values for regular checkout. Employer Intro requires
`FLUTTERWAVE_INTRO_EMPLOYER_ENABLED=true`,
`FLUTTERWAVE_INTRO_RENEWALS_CONFIRMED=true`,
`FLUTTERWAVE_INTRO_CARD_IDENTITY_CONFIRMED=true`,
`FLUTTERWAVE_INTRO_FINGERPRINT_FIELD` set to the verified response field,
`FLUTTERWAVE_INTRO_MERCHANT_COUNTRY` set to the merchant's two-letter
country code, and the stable shared identity key. Optionally set
`FLUTTERWAVE_INTRO_RETRYABLE_DECLINE_CODES` to verified values.
Talent has independent `FLUTTERWAVE_INTRO_TALENT_ENABLED` and
`FLUTTERWAVE_INTRO_TALENT_SETUP_CONFIRMED` controls. Those variables
cannot supply a hosted no-charge setup adapter. The role remains
unavailable until an approved adapter is registered.

To switch back, set `SUBSCRIPTION_PAYMENT_PROVIDER=bachs`. Keep both
providers' credentials, webhook subscriptions, capability confirmations
and identity key configured for outstanding checkouts and renewals.
Apply the Railway variable changes by deploying the backend service.
