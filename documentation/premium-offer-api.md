# Limited-time premium offer API

The offer state is shared by all prompts on an account. Requests require a
Talent or Employer bearer token. The server derives the account and role from
the authenticated user and responds with `Cache-Control: private, no-store`.

## GET /api/premium-offer

Returns the current state without recording a view or starting the countdown.

```json
{
  "status": "active",
  "expiresAt": "2026-12-13T10:00:00.000Z",
  "serverNow": "2026-12-11T10:00:00.000Z"
}
```

| Status | Meaning |
| --- | --- |
| `not_started` | The account has never clicked Pay. `expiresAt` is `null`. |
| `active` | The account has clicked Pay and the deadline is in the future. |
| `expired` | Server time is at or beyond the original deadline. The deadline remains in the response. |

The browser uses `expiresAt` and `serverNow` to render the live countdown
after the first click. Reloading or signing in elsewhere reads the same
deadline. At zero, the prompt displays “This offer has ended” and links to
standard checkout for Talent or the standard plan selector for Employers.

## POST /api/premium-offer/events

```json
{
  "feature": "portfolio_themes",
  "action": "click"
}
```

Allowed features are `profile_views`, `jobs`, `application_tracking`,
`messaging`, `portfolio_themes`, `extra_projects`, and `cv_rewrite`.

- `view` increments the account's view counter for that feature.
- `click` increments its click counter. The first click on any feature
  atomically stores the database time plus 48 hours. Later clicks preserve
  the same deadline, including after expiry.

The response has the same shape as GET. Requests with an unsupported action,
an unknown feature, or additional fields receive `400`. Unauthenticated
requests receive `401`. Authenticated roles outside Talent and Employer
receive `403`.

## Subscription checkout

The prompt gets the current provider-backed terms from `GET
/api/payments/intro-offer`. Talent reviews the Public Listing trial. Employers
select one of the returned renewal plans and review the initial charge and the
monthly rate for that plan. The Talent trial starts at USD 0. New Employer
intros start at USD 1.00, plus any buyer processing fee quoted by Bachs.
An active click opens the shared consent dialog.

The dialog submits the existing `POST /api/payments/intro-checkout` endpoint
with `accepted: true`, the displayed `termsVersion`, and `renewalPlan`. The
server validates eligibility and sends the payment provider’s hosted URL.
Subscription access starts after provider verification through the existing
payment flow.

Once the account’s countdown expires, `GET /api/payments/intro-offer` returns
`{ "available": false }`. With valid checkout terms, `POST
/api/payments/intro-checkout` returns `409 INTRO_OFFER_EXPIRED` before creating
or returning a checkout. An issued checkout can still settle through the normal
payment reconciliation flow. Accounts that have never started the countdown
can continue to use the existing signup and plan-page intro entry points.

After expiry, Talent opens the standard Public Listing checkout. Employers
choose a standard tier on the Packages page. Both paths use the existing
subscription checkout and verification endpoints.

## Feature endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /api/profiles/:userType/:userId/views` | Verified owners without an active paid plan receive `403 PREMIUM_OFFER_REQUIRED`. Aggregate view counts and view recording are still available through their existing endpoints. |
| `GET /api/applications/activity-feed` | Talent without active Public Listing receives `403 PREMIUM_OFFER_REQUIRED`. |
| `GET /api/applications/my-applications` | Returns `trackingLocked` alongside the list. With tracking locked, application records still support the Applied indicator, and status and update timestamps are omitted. The `summaryOnly=true` response shape is unchanged. |
| `POST /api/jobs/create` | The Free Employer limit is 20 stored jobs. The 21st returns `403 JOB_POST_LIMIT_REACHED`. Paid Employer limits and job edits are unchanged. |
| `POST /api/messages/send` | Free Talent can send five messages total across recipients. Existing outgoing messages count. The sixth new send returns `403 TALENT_MESSAGE_LIMIT_REACHED`. Retrying an already-saved message with its request key keeps the existing replay behavior. Paid Talent and Employer tier rules are unchanged. |

Portfolio themes, extra projects, and CV Rewrite continue to use their
feature-specific entitlement checks. Free Talent sends use the transaction-capable
MongoDB configuration described in the project README to serialize quota checks
with message insertion.
