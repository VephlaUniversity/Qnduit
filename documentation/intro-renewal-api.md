# Intro offer and renewal API

Both offers require an authenticated, verified first-time paid subscriber.
Prior verified subscriptions and previous Intro redemptions disqualify the
account. A verified provider card identity can redeem only once across roles
and accounts. Failed payments and complimentary grants are not prior paid
subscriptions.

- `GET /api/payments/intro-offer` returns `available: false` when ineligible
  or the merchant capability is disabled. Talent receives `terms` for
  USD 1.00 upfront for 48 hours of Public Listing, followed by USD 5.99
  monthly. Standard Public Listing costs USD 5.99 monthly from checkout.
  Existing free Intro and USD 1.99 renewals keep their accepted terms. Employer
  receives `renewalOptions` for Bronze, Silver and Platinum. All Employer
  options for new Bachs checkouts use a USD 1.00 base price plus any
  Bachs-quoted buyer processing fee for 48 hours of Platinum. The first
  verified paid renewal activates the selected tier at its catalogue
  price (Bronze USD 6.99, Silver USD 8.99, Platinum USD 12.99 monthly).
  Historical USD 0.99 attempts retain the terms and verification path
  recorded when they were created.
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
- **Bachs** uses native mixed-cart checkout for new Talent and Employer Intro.
  Talent requires merchant-paid fees, a dedicated one-time fee product
  and a separate monthly product with a two-day trial. The standard product
  must have no trial. Historical attempts retain their original product IDs.
  Only verified paid invoices extend native access.
  The first product is the USD 1.00 one-time item and the second is the
  selected USD monthly product with a two-day trial. The adapter saves
  the checkout-specific hosted USD card quote and verifies the original
  payment and both product lines on return. A fee is accepted only when
  the verified processing breakdown and gross paid amount match that
  quote. The linked subscription must match the selected product, USD
  monthly amount, customer and checkout, and its trial-end date must
  match the first bill date. A customer email in the payment payload
  cannot replace checkout and subscription links or signed saved-card
  evidence. The legacy adapter remains available to reconcile existing
  USD 0.99 attempts under their original references. The callback and signed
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
Employer periods retain the existing deadline-based access grace for the
legacy worker. Native Bachs Intro and regular subscriptions use the
provider's billing schedule. Native Employer Intro is excluded from the
QNDUIT charge worker. Verified paid invoices control the move to the
selected paid tier.

Old hosted links cannot be resumed as revised offers. Verified collections
from old unredeemed attempts are retained for reconciliation under the
original reference. Previously activated historical access and in-flight
renewal reconciliation are preserved. Previously paid Talent subscribers
with complete legacy monthly consent can continue their existing USD 5.99
schedule. Legacy consent cannot authorize the revised offer.

## Provider test evidence and rollout gates

### Flutterwave Test Mode

Keep both `FLUTTERWAVE_INTRO_TALENT_ENABLED` and
`FLUTTERWAVE_INTRO_EMPLOYER_ENABLED` set to `false`. Regular Talent Public
Listing and Employer Bronze purchases completed through hosted Test Mode
checkout. Server-side verification matched each transaction reference,
USD amount, and plan before activating access.

- Employer Intro verified a successful USD 1.00 upfront transaction with
  a saved card token. The fixed Bronze payment plan was USD 6.99 monthly.
  `GET /v3/subscriptions` returned HTTP 400,
  “Service error. Please contact support.” Email, transaction, plan, and
  next-due date filters all returned the same error. Neither subscription
  linkage nor the first charge date was established. Ask Flutterwave for
  the merchant-supported way to set the first invoice at +48 hours,
  retain the monthly interval, and retrieve the resulting subscription
  and next billing date.
- Talent's USD 0.00 Standard checkout request returned a hosted link,
  but the hosted page displayed “Invalid parameter (`amount`): Kindly
  terminate this session and reconfirm the data.” It did not offer a card
  form. Verification by reference returned HTTP 400, “No transaction
  was found for this id.” Ask Flutterwave for a supported no-charge
  hosted card enrollment, off-session USD agreement evidence, and the
  same +48-hour first-billing capability for USD 1.99 monthly.

### Bachs Sandbox

The native Sandbox experiments used a disposable local preview and
fixture card identities. Bachs verified a no-charge Talent trial and
scheduled USD 1.99 monthly. Mixed Employer carts supported a USD 1.00
upfront base price and a two-day trial of the selected recurring product.
The hosted Sandbox quoted the buyer's gross amount and the quote API
itemized the fee. The hosted page showed the gross total and offer base
but did not separately label the processing fee. Submitted Sandbox
checkouts matched the underlying quote and yielded linked provider
subscriptions at the selected monthly prices.

An accelerated, separate Silver trial produced a verified USD 8.99 paid
invoice and a signed `invoice.paid` event. The local trial boundary
needed reconciliation because the paid period started early. An
isolated synthetic signed invoice at the original trial boundary
automatically transitioned Platinum Intro to paid Silver. Existing
unmodified Sandbox renewal schedules remain scheduled until a paid
invoice is verified.

Three signed `payment_method.saved` events exposed
`data.payment_method_id`, which differed across two customers using
the same Sandbox test card. No `card_fingerprint` or
`card.fingerprint` was present. Keep merchant Intro gates closed until
Bachs confirms a stable cross-customer card identifier and the native
billing integration has been verified without fixture overrides.
Cross-provider card identity remains unverified.

### Deployment boundaries

Talent uses separate IDs in each environment. Set
`BACHS_TALENT_PUBLIC_PRODUCT_ID` for standard checkout,
`BACHS_INTRO_TALENT_FEE_PRODUCT_ID` for the one-time charge and
`BACHS_INTRO_TALENT_PUBLIC_PRODUCT_ID` for deferred monthly billing.
Keep legacy products and saved agreements intact. Confirm signed delivery of
payment_method.saved, checkout.completed, checkout.expired, collection.succeeded,
collection.failed, customer.subscription.created/updated/deleted, invoice.paid
and invoice.payment_failed before enabling new purchases.

The Bachs Employer adapter requires four separate Bachs catalog products.

| Backend setting | Product |
| --- | --- |
| `BACHS_INTRO_EMPLOYER_FEE_PRODUCT_ID` | One-time USD 1.00 base item |
| `BACHS_INTRO_EMPLOYER_BRONZE_PRODUCT_ID` | USD 6.99 monthly, two-day trial |
| `BACHS_INTRO_EMPLOYER_SILVER_PRODUCT_ID` | USD 8.99 monthly, two-day trial |
| `BACHS_INTRO_EMPLOYER_PLATINUM_PRODUCT_ID` | USD 12.99 monthly, two-day trial |

Use Sandbox products for local tests and leave production Intro switches
off. The hosted quote route was verified in Sandbox. Confirm its production
contract and stable signed card identity with Bachs before rollout. A
missed, ambiguous or mismatched quote, receipt or subscription stays
unverified under its original reference. This change does not select an
operational reconciliation approach.

The checked-in template selects Bachs for regular checkout and keeps
the Intro switches off. Retain the configured provider credentials and
webhook endpoints for existing subscriptions when switching the default
provider. Existing renewal and callback reconciliation uses the stored
provider. `INTRO_RENEWAL_WORKER_DISABLED=true` disables the legacy QNDUIT
charge worker for the isolated native-provider preview. Native payment
reconciliation uses provider events.

The local provider switch regressions use simulated provider HTTP
responses and synthetic signed events. They exercise account-level
payment guards, callback and event correlation, renewal ownership and
replay. Test Mode checkouts and the separate Bachs Sandbox invoice are
provider-observed evidence. Disposable fixture identities, local test harnesses, and credentials are
outside the repository.
