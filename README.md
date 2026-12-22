# QNDUIT

QNDUIT connects Talent and Employers through public profiles, jobs, applications, messaging and subscription plans. Admins manage accounts, jobs, subscriptions and Support. This document describes the repository.

## Table of contents

- [Quick start for reviewers](#quick-start-for-reviewers)
- [Interface examples](#interface-examples)
- [Architecture and stack](#architecture-and-stack)
- [Technology stack](#technology-stack)
- [Repository layout](#repository-layout)
- [Local setup](#local-setup)
- [Configuration](#configuration)
- [Authentication and access](#authentication-and-access)
- [Workflows and limitations](#workflows-and-limitations)
- [API reference](#api-reference)
- [Blog API](#blog-api)
- [Activity, discovery and Support contracts](#activity-discovery-and-support-contracts)
- [Data and operational readiness](#data-and-operational-readiness)
- [Verify the installation](#verify-the-installation)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)

---

## Quick start for reviewers

| Step | Action                                                                                                                                                                                  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Install Node.js 22, npm and a transaction-capable MongoDB replica set.                                                                                                                  |
| 2    | Install the frontend and backend dependencies separately with `npm ci` in the repository root and in `backend/`.                                                                        |
| 3    | Copy `.env.example` to `backend/.env`, then configure a local database URI and JWT secret. Use test credentials for any provider you need.                                              |
| 4    | Start the backend from `backend/` with `npm run dev`; start Vite from the repository root with `npm run dev`.                                                                           |
| 5    | Before using the browser, set a local `VITE_API_BASE_URL` and address the production-only CORS origins described in [Local setup](#local-setup). Otherwise the local frontend may contact production. |
| 6    | Check the server logs and browser Network panel. External services and transactional features require their own configuration and readiness checks.                                     |

See [Local setup](#local-setup) and [Configuration](#configuration) for details and limitations.

---

## Interface examples

These screenshots were captured during local testing with synthetic job and Admin data. They illustrate the interface; they are not evidence of production deployment or provider delivery.

<details>
<summary>Talent job discovery: Employer and Admin jobs</summary>

![Talent job discovery showing synthetic Employer and Admin jobs](documentation/screenshots/talent-job-discovery.png)

</details>

<details>
<summary>Admin job creation form</summary>

![Admin job creation form with synthetic data](documentation/screenshots/admin-job-form.png)

</details>

## Architecture and stack

The Vite frontend is a React 19 single-page application with React Router, Tailwind CSS, Axios and Radix UI components. The backend is an Express 5 API running on Node.js, using Mongoose and MongoDB. Authentication uses JWTs and bcrypt. Flutterwave handles the mounted payment flow, SendGrid sends email; Cloudinary stores uploaded media and authenticated message attachments. Leaflet/OpenStreetMap support map UI. The current deployment uses a cPanel-hosted frontend and Railway backend; deployment and external-service settings are managed separately from this repository.

The browser calls the Express API, which checks identity and role, reads or writes MongoDB, and calls providers for payments, email and media. Subscription activation and other multi-document workflows use MongoDB transactions. A transaction-capable replica set or sharded deployment is therefore needed for those workflows; a standalone MongoDB server is insufficient.

## Technology Stack

| Area                        | Technologies                                                             |
| --------------------------- | ------------------------------------------------------------------------ |
| Frontend                    | React 19, Vite, React Router, JavaScript                                 |
| Styling and UI              | Tailwind CSS, Radix UI, Lucide React, React Icons, Framer Motion, Sonner |
| Frontend utilities          | Axios, Zod, DOMPurify, date-fns, Day.js                                  |
| Charts and maps             | Recharts, Leaflet, React Leaflet, OpenStreetMap                          |
| Backend                     | Node.js, Express 5                                                       |
| Database                    | MongoDB, Mongoose                                                        |
| Authentication and security | JWT, bcrypt, Helmet, CORS, express-rate-limit, express-validator         |
| Payments                    | Flutterwave, Bachs, @bachs/sdk, Axios                                                              |
| Email                       | SendGrid                                                                 |
| Media and attachments       | Cloudinary, Multer, private server-side staging                          |
| Deployment                  | cPanel for the frontend; Railway for the backend                         |
| Development tools           | npm, ESLint, Nodemon, Git, GitHub                                        |

```mermaid
flowchart LR
    Frontend["React Frontend"] --> API["Express API"]
    API --> DB[("MongoDB")]

    API --> FW["Flutterwave"]
    API --> B["Bachs"]

    FW --> FWH["Flutterwave Webhook"]
    B --> BH["Bachs Webhook"]

    FWH --> API
    BH --> API

    API --> Lifecycle["Shared Subscription Lifecycle"]
    Lifecycle --> DB
```

## Repository layout

| Path                                                                 | Purpose                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------------------- |
| `src/App.jsx`                                                        | Frontend routes and dashboard entry points                 |
| `src/components/auth/`                                               | Signup and sign-in interfaces                              |
| `src/components/{talentDashboard,employerDashboard,adminDashboard}/` | Role-specific interfaces                                   |
| `src/components/pages/`, `profiles/`, `home/`                        | Public pages and profile components                        |
| `src/components/utils/`                                              | API base, session, request and feature helpers             |
| `public/`                                                            | Static assets                                              |
| `backend/src/app.js`, `server.js`                                    | API composition and process entry point                    |
| `backend/src/routes/`, `controllers/`                                | Mounted endpoints and request handling                     |
| `backend/src/models/`, `services/`                                   | MongoDB models and business workflows                      |
| `backend/src/middleware/`, `utils/`, `config/`                       | Authorization, uploads, provider helpers and configuration |
| `backend/src/scripts/`, `backend/scripts/`                           | Operational scripts and packaging checks                   |

## Local setup

1. Install Node.js 22, npm and a local MongoDB replica set. Use isolated test accounts and provider sandbox credentials.
2. From the repository root run `npm ci`; then run `cd backend && npm ci`.
3. Copy the root example to the backend: `cp .env.example backend/.env`. Set a local `MONGO_URI` and a strong `JWT_SECRET`; configure only the external services needed for your test. The backend loads `.env` from its working directory, so start it from `backend/`.
4. Create a private staging directory if testing attachments, for example `mkdir -p /tmp/qnduit-private-attachments && chmod 700 /tmp/qnduit-private-attachments`. Ensure it is outside the application and public directories and accessible by the backend user. Provision the required indexes separately as described below.
5. Run `cd backend && npm run dev` in one terminal. In another, from the root run `npm run dev`. The backend defaults to port 5000 and Vite normally uses 5173.
6. **Local browser integration needs configuration work:** set `VITE_API_BASE_URL` when starting Vite to select an isolated local API; the existing deployed API remains the default when the variable is absent. `backend/src/app.js` only allows the QNDUIT production origins, so use an approved local proxy or local-only CORS configuration. Check the Network panel before testing; do not commit production credentials or exercise production accounts.

`npm run build` builds the frontend. `cd backend && npm run build` checks backend package/import integrity; it does not establish provider or database readiness. `npm run lint` runs frontend lint. The backend `npm test` script is a placeholder and intentionally fails; it is not an automated test suite.

**Secrets:** the example contains placeholders only. The existing `.gitignore` does not automatically exclude every `.env` file, so explicitly check `git status` before staging and never add local credentials. Create an Admin only in an isolated environment with the reviewed `backend/src/scripts/createAdmin.js` script and `ADMIN_*` values; do not use its credentials outside that environment.

## Configuration

`.env.example` lists names used by the source. Copy it to `backend/.env`, not the frontend. No real values belong in Git.

| Variables                                                                                                                                                       | Purpose / requirement                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGO_URI`, `JWT_SECRET`                                                                                                                                       | Database connection and signing/verification of access tokens; required for normal operation.                                                  |
| `PORT`, `NODE_ENV`                                                                                                                                              | HTTP port (default 5000) and runtime mode.                                                                                                     |
| `FRONTEND_URL`, `BACKEND_URL`                                                                                                                                   | URLs used in password-reset, job and payment callback flows; use environment-appropriate URLs.                                                 |
| `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`, `CONTACT_RECEIVER_EMAIL`                                                                                             | SendGrid credentials/sender and contact-message recipient. Required for the relevant email flows.                                              |
| `FLW_SECRET_KEY`, `FLW_SECRET_HASH`, `FLW_TALENT_PUBLIC_PLAN_ID`, `FLW_EMPLOYER_BRONZE_PLAN_ID`, `FLW_EMPLOYER_SILVER_PLAN_ID`, `FLW_EMPLOYER_PLATINUM_PLAN_ID` | Flutterwave API, webhook verification and plan IDs for paid checkout.                                                                          |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                                                                                          | Cloudinary media and private attachment storage.                                                                                               |
| `MESSAGE_ATTACHMENTS_ENABLED`, `MESSAGE_ATTACHMENT_STORAGE`, `MESSAGE_ATTACHMENT_DIR`                                                                           | Attachments require exactly `true`, `cloudinary`, and a private absolute staging path, plus provider and index readiness. Disabled by default. |
| `MESSAGE_UNREAD_SINCE`                                                                                                                                          | Empty disables unread counts; otherwise use an exact ISO UTC timestamp such as `2026-10-27T00:00:00.000Z`. It sets the rollout cutoff.         |
| `NOTIFICATION_CAPTURE_ENABLED`, `NOTIFICATION_DELIVERY_ENABLED`                                                                                                 | Separate opt-in capture and delivery switches; enabled only with exact `true`.                                                                 |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`                                                                                                                   | Admin creation script only.                                                                                                                    |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET`, `SUBSCRIPTION_PAYMENT_PROVIDER=flutterwave`, `BACHS_EMPLOYER_BRONZE_PRODUCT_ID`, `BACHS_EMPLOYER_PLATINUM_PRODUCT_ID`, `BACHS_EMPLOYER_SILVER_PRODUCT_ID`, `BACHS_TALENT_PUBLIC_PRODUCT_ID`                                                                                                                       | Legacy Stripe code; do not assume the unmounted handlers are active payment integrations. The backend automatically selects the Bachs API environment based on the API key prefix. Bachs product IDs must also be correctly configured for the relevant subscription plans. These IDs are passed into checkout creation through the existing provider-specific subscription configuration. They are different from Flutterwave payment plan IDs.                                                     |


Changing environment variables requires restarting/redeploying the backend process. Provider credentials being present does not prove that a provider operation works.


## Authentication and access

Talent and Employer register, verify their email and sign in through the respective signup endpoints and shared login; Admins use their own login. Password reset uses an emailed link. Protected API requests use `Authorization: Bearer <token>`; middleware verifies the account and role, and controllers apply ownership/status restrictions. Token expiration is 30 days for Talent/Employer and seven days for Admin. Suspended accounts have restricted access, including their own Support flow; deleted or invalid accounts cannot continue authenticated use. See `authMiddleware.js`, `accountAccess.js`, and route/controller checks for the exact policy.

Paid and verified/publication rules govern Talent public visibility. Employer messaging requires an eligible active Silver or Platinum subscription; Bronze and Free do not gain access. The free/ineligible Employer job limit counts stored jobs, including certain deleted records; eligible paid plans have different limits. Check the current policy and server response instead of trusting frontend visibility alone.


## Payment Provider Architecture

QNDUIT supports two payment providers: Flutterwave and Bachs.

Both providers support the subscription payment flow, but each has its own checkout creation and payment confirmation integration. Verified payments are processed through the same shared subscription lifecycle, which manages payment records, subscription activation and reconciliation.

Bachs additionally supports recurring subscription synchronization, invoice processing and provider-side subscription plan updates.

## Workflows and limitations

- **Talent:** manage profile/resume, gallery, education, experience and skills; discover jobs and Employers; save and apply to jobs; manage meetings, messages and Support. Public Talent routes expose an allowlisted profile only when publication eligibility is satisfied.
- **Employer:** manage company profile, post and manage Employer jobs, review Employer-job applications, follow/save Talent, schedule meetings, select plans and use eligible messaging.
- **Admin:** manage Talent and Employer accounts and Employer jobs; create/manage Admin jobs in a separate collection. Published Admin jobs enter the shared job discovery/application flow. Applications are stored separately; an Admin application review page and Admin application list/detail/count endpoints are not implemented in this revision. Job attribution uses the authenticated Admin ID.
- **Subscriptions:** Flutterwave callbacks/webhook use the shared activation lifecycle. After a successful transaction, a durable confirmation event is dispatched via SendGrid; provider acceptance is not proof of inbox delivery. Admin invoice preview/send uses linked subscription/payment records. Invoice amounts are stored checkout amounts and `paidAt` is application activation time, not necessarily provider settlement evidence. Cancellation removes application access; it does not by itself stop provider billing or refund. Downgrade is recorded as pending, not automatically applied.
- **Messages:** authenticated participants can send text and, when configured, attachments. Employer access is checked separately. Private downloads validate participant identity. Attachment processing also requires Cloudinary, secure staging and the declared unique Message index. Recovery is started by the backend process; validate storage durability and provider operations during deployment.
- **Support:** Talent/Employer tickets are scoped to their owner; Admins manage them. Older email-only tickets may need explicit ownership reconciliation. Notifications and unread counts have separate rollout switches.

## API reference

All paths below start with `/api`. `Public` means no route-level login; individual controllers may validate additional input. `T`, `E`, `A` mean authenticated Talent, Employer and Admin; `Auth` means authenticated with additional controller checks. Source, ownership, verification, subscription and rate-limit checks still apply. `:id` and other colon-prefixed fields are path parameters. Inspect the matching route and controller for the complete request validation and response shape.

| Method and path                                                                                                                                                                                                          | Access                               | Purpose                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------- |
| `POST /auth/login`, `/auth/forgot-password`, `/auth/reset-password/:token`                                                                                                                                               | Public                               | Sign in and password reset                                                      |
| `GET /auth/session`                                                                                                                                                                                                      | T/E                                  | Current session identity/status                                                 |
| `POST /admin/auth/login`                                                                                                                                                                                                 | Public                               | Admin sign-in                                                                   |
| `PATCH /admin/auth/{talents,employers}/:id/verification`                                                                                                                                                                 | A                                    | Set verification                                                                |
| `POST /talents/register`, `/talents/verify`                                                                                                                                                                              | Public                               | Talent signup and email verification                                            |
| `POST /talents/resume`; `PUT /talents/:id/profile`, `/talents/:id/plan`, `/talents/update`                                                                                                                               | Auth; profile/plan T                 | Talent resume/profile/plan                                                      |
| `GET /talents/profile`, `/talents/search-by-email`                                                                                                                                                                       | Auth; search E                       | Current profile / Employer search                                               |
| `GET /talents/:id/dashboard`, `/talents/public`, `/talents/public/:username`                                                                                                                                             | Public route                         | Dashboard data and eligible public profiles                                     |
| `POST /employers/signup`, `/employers/verify`                                                                                                                                                                            | Public                               | Employer signup / verification                                                  |
| `PUT /employers/update`; `GET /employers/profile`, `/employers/messaging-access`, `/employers/subscription`; `POST /employers/pay`                                                                                       | E                                    | Profile, entitlement and checkout                                               |
| `GET /employers/saved-candidates`; `POST`, `DELETE /employers/saved-candidates/:id`                                                                                                                                      | E                                    | Saved Talent                                                                    |
| `POST /payments/create-checkout`; `GET /payments/subscription`                                                                                                                                                           | Auth                                 | Talent checkout / subscription                                                  |
| `POST /payments/employer/create-checkout`, `/payments/employer/pay-later`; `GET /payments/employer/subscription`                                                                                                         | Auth                                 | Employer checkout, unpaid selection and subscription; controller validates role |
| `GET /payments/callback`, `/payments/employer/payment/callback`; `POST /payments/flutterwave/webhook`                                                                                                                    | Public provider entry                | Verify provider callback/webhook; never treat unverified input as payment proof |
| `GET /jobs`, `/jobs/search`, `/jobs/suggest`, `/jobs/public/:id`, `/jobs/related/:id`                                                                                                                                    | Public                               | Search and public job details                                                   |
| `POST /jobs/create`; `PUT /jobs/update/:id`; `DELETE /jobs/delete/:id`; `GET /jobs/my-jobs`, `/jobs/:id`                                                                                                                 | E                                    | Employer-owned job management                                                   |
| `POST /jobs/:id/contact`                                                                                                                                                                                                 | Auth                                 | Contact Employer job poster, subject to limits                                  |
| `POST /applications/apply`; `GET /applications/my-applications`                                                                                                                                                          | T                                    | Apply and view own history; body includes `jobId` and source for Admin jobs     |
| `GET /applications/job/:jobId`, `/applications/employer`; `PATCH /applications/:applicationId/archive`, `/applications/:applicationId/status`                                                                            | E                                    | Employer job applications only                                                  |
| `GET`, `POST /saved-jobs`; `POST /saved-jobs/remove-job`                                                                                                                                                                 | Auth                                 | Saved jobs; explicit source distinguishes Admin and Employer jobs               |
| `POST /meetings/create`; `PUT /meetings/update/:id`; `GET /meetings/my-meetings`, `/meetings/:id`; `DELETE /meetings/delete/:id`                                                                                         | E                                    | Employer meeting management                                                     |
| `GET /meetings/talent-meetings`; `DELETE /meetings/cancel/:id`                                                                                                                                                           | T                                    | Talent meetings                                                                 |
| `PUT`, `GET /resume`                                                                                                                                                                                                     | Auth                                 | Save or retrieve own resume                                                     |
| `POST /messages/send`, `/messages/heartbeat`, `/messages/presence`; `GET /messages`, `/messages/chats`, `/messages/search`, `/messages/unread`, `/messages/:messageId/attachments/:attachmentId`; `PATCH /messages/read` | T/E; Employer requires eligible plan | Messages, presence, unread acknowledgements and authorized attachments          |
| `GET /follows/employers/search`, `/follows/employers/following`, `/follows/status/:employerId`; `POST`, `DELETE /follows/employers/:employerId`                                                                          | T                                    | Discover and follow Employers                                                   |
| `GET /follows/talents/followers`, `/follows/talents/following`; `POST`, `DELETE /follows/talents/:talentId`                                                                                                              | E                                    | Employer follow workflows                                                       |
| `POST /support/tickets`, `/support/tickets/:ticketId/replies`; `GET /support/tickets/mine`                                                                                                                               | T/E                                  | Own Support tickets                                                             |
| `GET /support/admin/tickets`; `PATCH /support/admin/tickets/:ticketId/status`; `POST /support/admin/tickets/:ticketId/replies`; `DELETE /support/admin/tickets/:ticketId`                                                | A                                    | Support administration                                                          |
| `GET /profiles/:userType/:userId`, `/profiles/:userType/:userId/views`, `/profiles/:userType/:userId/views/summary`; `POST /profiles/:userType/:userId/views`                                                            | Verified T/E                         | Profiles and view tracking; ownership checks apply                              |
| `GET /notifications`; `POST /notifications/read-displayed`, `/notifications/:id/read`                                                                                                                                    | T/E                                  | Notifications when rollout is enabled                                           |
| `PUT /gen/change-password`; `DELETE /gen/delete-account`; `GET /gen/search`                                                                                                                                              | Auth                                 | Account utilities                                                               |
| `GET /gen/stats`; `POST /contact`                                                                                                                                                                                        | Public                               | Public statistics and contact form                                              |
| `GET /admin/dashboard`, `/admin/talents`, `/admin/talents/:id`, `/admin/employers`, `/admin/employers/:id`                                                                                                               | A                                    | Dashboard and account records                                                   |
| `PATCH /admin/{talents,employers}/:id/status`, `/admin/{talents,employers}/:id/verification`; `DELETE /admin/{talents,employers}/:id`                                                                                    | A                                    | Account management                                                              |
| `GET /admin/jobs`, `/admin/jobs/:id`; `PATCH /admin/jobs/:id/flag`; `DELETE /admin/jobs/:id`                                                                                                                             | A                                    | Manage Employer jobs                                                            |
| `GET`, `POST /admin/posted-jobs`; `GET`, `PATCH`, `DELETE /admin/posted-jobs/:source/:id`; `PATCH /admin/posted-jobs/:source/:id/status`, `/admin/posted-jobs/:source/:id/flag`                                          | A                                    | Separate Admin jobs; source identifies Admin job records                        |
| `GET /admin/subscriptions/stats`, `/admin/subscriptions`, `/admin/subscriptions/:type/:id`; `GET`, `POST /admin/subscriptions/:role/:accountId/{invoice-email,cancel,downgrade}`                                         | A                                    | Subscription records, previews and actions                                      |

For getting Talent CV options during job application to choose which to apply with: GET /api/applications/cv-options
For authenticated Talent, `GET /talents/portfolio-appearance` and successful
`PUT /talents/portfolio-appearance` return optional `title` and `description` in
`portfolioAppearance`. Unset fields return `null`. PUT accepts either field
independently, trims text, and clears the field for `null` or blank text.
Omitted fields retain their current values. Title and description limits are
100 and 160 characters respectively. Invalid input returns 400. Writes require
the existing Public Listing entitlement, including eligible no-charge
subscriptions, and return 403 without it.

Appearance GET and PUT responses also include `socialImage` (public
`{ url, width, height }` or `null`) and `socialImageVersion` (initially 0).
`PUT /talents/portfolio-appearance/social-image` accepts one multipart
`socialImage` JPG or PNG up to 5 MiB, 16 megapixels and 8192 pixels per side.
`DELETE /talents/portfolio-appearance/social-image` removes it. Both require
an authenticated eligible Talent owner and an `If-Match` header containing
the quoted current version. A missing or invalid version returns 428 and a
stale version returns 409. A confirmed change returns the image and the
incremented version. After `SOCIAL_IMAGE_SAVE_PENDING`, reload the appearance
before retrying. Social image mutations preserve the cover and sharing text.

Appearance GET and PUT responses include `allowSearchIndexing` (boolean).
PUT accepts `false` to request exclusion or `true` to allow indexing, and
returns 400 for non-boolean values. Omitting the field preserves the saved
choice. Existing portfolios with no setting keep their current behavior and
return `true`. The same Public Listing write requirement applies. A saved
opt-out continues after eligibility ends and leaves publication unchanged.

## Public bachs webhook endpoint:

POST /api/payments/bachs/webhook

## Supported Bachs Webhook Events

Event

Purpose

collection.succeeded

Processes successful hosted checkout collections.

customer.subscription.created

Synchronizes newly created Bachs subscriptions.

customer.subscription.updated

Synchronizes subscription status and provider-side changes.

customer.subscription.deleted

Processes confirmed subscription cancellation events.

invoice.created

Records and reconciles relevant invoices, including Employer upgrade invoices.

invoice.paid

Processes paid invoice events.

invoice.payment_failed

Synchronizes invoice payment failures.

Unrecognized event types are ignored by the current webhook handler.

## Payment Verification

For a successful Bachs collection, the backend checks the provider event and its payment evidence before activating a QNDUIT subscription.

The checks include:

Successful provider collection status.

A valid QNDUIT payment reference.

A valid Bachs checkout ID matching the saved checkout.

A valid provider charge ID.

Valid product-cart information.

A positive payment amount and valid currency.

Matching provider, checkout and product evidence in the shared subscription lifecycle.

The expected payment amount and currency.

Unmatched or ambiguous payment references are not assigned to an account automatically. Such charges are retained for reconciliation.

Webhook Idempotency and Retries

Bachs webhook event IDs are persisted using the SubscriptionProviderEvent model.

Events move through processing states, including:

received

processing

processed

ignored

failed

The handler claims events before processing them. Duplicate events that have already been handled are acknowledged without applying the same operation again.

Failed or stale processing attempts can be retried. Events that are still being processed receive a retryable response instead of being treated as completed.

## Employer Subscription Upgrades with Bachs

QNDUIT includes a separate Employer subscription upgrade flow using the payment-upgrade-v1 execution policy.

For Bachs-managed subscriptions, the backend submits the provider-side subscription plan update using the configured target product ID and immediate proration invoicing.

The new QNDUIT plan is not activated merely because Bachs accepted the subscription update.

The backend waits for the related invoice evidence, verifies the invoice and checks the current provider subscription against the expected upgrade operation. The upgrade is applied only after the required payment evidence has been confirmed.

This protects the existing subscription from being upgraded prematurely when an invoice is still pending or payment has failed.

# QNDUIT AI CV Rewrite

## Architecture and stack

QNDUIT also integrates the OpenAI Responses API for AI-powered CV rewriting. The backend extracts content from a Talent's saved Master CV, combines it with the supplied job description, and requests a structured, job-tailored CV. Generated versions are stored separately from the original resume and can be reviewed, edited and exported. AI processing is handled server-side; the OpenAI API key is never exposed to the frontend.

## Technology stack

| AI integration | OpenAI Responses API, structured outputs |

## Configuration

| Variables | Purpose / requirement |
|---|---|
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Backend-only OpenAI API authentication and model selection for CV Rewrite. Required for AI generation; never expose or commit the API key. |

CV Rewrite sends extracted Master CV text and the relevant job description to the OpenAI Responses API for tailoring. The integration uses structured output and sets `store: false` on the API request. The API key and model configuration must remain in the backend environment. Do not add the key to frontend environment variables, browser requests, source files or Git. Missing or invalid OpenAI configuration prevents AI generation but does not disable existing resume upload, editing or management functionality.

### AI CV Rewrite frontend

QNDUIT provides an AI-powered CV Rewrite feature inside the Talent Resumes page. It creates a tailored CV for a specific job using the Talent's existing saved Master CV and the supplied job description.

**Access and eligibility**

- CV Rewrite is restricted to authenticated Talent accounts with the existing eligible Public Listing subscription entitlement.
- The backend checks `status.eligibility.talentPublicProfile` through the existing subscription status service. The feature does not implement a separate payment or subscription verification system.
- Requests that do not satisfy the existing entitlement check are rejected.
- Generation also uses server-side rate limiting and concurrency protection.

**CV source and generation**

- The feature uses the currently active saved Master CV selected through the existing CV-selection service.
- Existing resume selection rules are preserved; ambiguous or unsupported CV states do not result in an arbitrary file being selected.
- The current extraction workflow supports PDF and DOCX documents. Legacy DOC files are not supported by the isolated text extraction parser.
- The backend validates the stored CV asset, downloads the document under configured size and timeout limits, and extracts its content through the existing isolated parser.
- The extracted CV content and supplied job title, company and job description are sent to the OpenAI Responses API.
- AI responses use structured output and source-segment evidence references to help identify which extracted CV content supports generated claims.
- Generated content should still be reviewed by the Talent. Evidence references are traceability information, not a guarantee that every AI-generated statement is factually correct.

**Master CV protection and generated versions**

- Generating a tailored CV does not overwrite, replace or modify the original Master CV.
- Generated CVs are saved as separate `CvRewrite` records.
- Each record retains the relevant source CV metadata and job information alongside its generated CV content, evidence references, warnings and revision information.
- Talents can retrieve their generated CV history and open individual saved versions.
- Access to a rewrite is restricted to its owning Talent account.

**Editing and exports**

- Talents can edit saved generated CV content without changing the original Master CV.
- Editing uses revision checking to prevent a stale copy from silently overwriting a newer version.
- Evidence references are retained only for unchanged content. Modified claims are identified as unverified and should be reviewed before use.
- Generated versions can be exported as PDF or editable DOCX files.
- Export operations use the saved generated CV content and do not require another AI generation request.

**Operational and privacy considerations**

- OpenAI credentials remain server-side.
- The OpenAI Responses API request uses `store: false`.
- Extracted CV content and job descriptions are sent to OpenAI for processing. Do not log full CV text, job descriptions, API credentials or other unnecessary personal information.
- AI generation depends on a working OpenAI API connection and valid backend configuration.
- The existing isolated CV parser remains separate from the AI integration. Do not introduce network access or AI calls into the parser worker.
- Successful frontend or backend builds do not prove that the OpenAI API, CV extraction, generation, database persistence or export operations are working. Verify these workflows independently.

## API reference


| Method and path | Access | Purpose |
|---|---|---|
| `POST /cv-rewrite/generate` | Eligible T | Generate a job-tailored CV using the Talent's active saved Master CV and supplied job details. |
| `GET /cv-rewrite` | Eligible T | Retrieve the authenticated Talent's generated CV history, with pagination. |
| `GET /cv-rewrite/:rewriteId` | Eligible T | Retrieve an individual generated CV belonging to the authenticated Talent. |
| `PATCH /cv-rewrite/:rewriteId` | Eligible T | Save edits to an owned generated CV using revision checking. |
| `GET /cv-rewrite/:rewriteId/export/:format` | Eligible T | Export an owned generated CV as PDF or DOCX. |


### CV Rewrite request and response behavior

All endpoints use the `/api` prefix and require an authenticated Talent session with the existing CV Rewrite entitlement. Ownership checks prevent one Talent from retrieving, editing or exporting another Talent's generated CV.

Generation accepts a job object containing the job title, company and description:

```json
{
  "job": {
    "title": "Backend Developer",
    "company": "Example Technology Ltd",
    "description": "Build and maintain backend services, APIs and database integrations."
  }
}
```

The backend obtains the source CV from the authenticated Talent's saved resume records. The client does not submit an arbitrary CV URL or select another Talent's file.

History supports pagination through its limit and cursor parameters. Individual records can be retrieved independently.

Editing requires the expected saved revision and the updated structured CV content:

```json
{
  "expectedRevision": 1,
  "content": {
    "...": "Updated generated CV content"
  }
}
```

The content object must conform to the backend CV Rewrite model. Stale revisions are rejected rather than silently replacing newer edits. The server also identifies modified content for which the original evidence references can no longer be retained.

Exports support `pdf` and `docx` as the format path parameter. Unsupported formats and unavailable records are rejected.

All operations remain scoped to the authenticated Talent. A valid login alone does not grant access without the existing subscription entitlement.

## Data and operational readiness


| `CvRewrite` | Stores separately generated, job-tailored CV versions, source CV metadata, job snapshots, structured content, evidence references, warnings and revision information. Records are owned by individual Talent accounts. |


CV Rewrite requires a working OpenAI API configuration, access to the existing saved Master CV asset, a functioning PDF/DOCX extraction environment and the required MongoDB model/index readiness. Verify source CV selection, extraction limits, OpenAI connectivity, structured output validation, ownership enforcement, revision handling and PDF/DOCX export before rollout. The feature does not replace the existing Resume model or its upload and editing workflows.

## Verify the installation


| CV Rewrite | Verify that an eligible Talent can generate a tailored CV from an active saved Master CV, retrieve generation history, open a saved version, edit it with revision checking, and export it as PDF and DOCX. Confirm that an ineligible Talent is denied access and that the original Master CV remains unchanged. |

# QNDUIT Anonymous AI CV Rewrite Trial

## 1. Overview

The anonymous CV Rewrite trial allows visitors to generate tailored CVs without creating an account.

Each recognised device receives **2 AI generation attempts** under the `cv-rewrite-launch-v1` campaign.

Features:
- PDF and DOCX CV uploads (maximum 10 MB).
- AI-powered CV tailoring using existing generation and evidence-validation services.
- CV editing and PDF/DOCX export.
- 24-hour generated-result availability.
- Anonymous sessions with 30-day validity.
- Device fingerprinting, Turnstile and server-side rate limiting.
- MongoDB-backed atomic attempt enforcement.

The anonymous implementation is separate from the existing authenticated CV Rewrite functionality.

## 2. API Endpoints

Base path: `/api/cv-rewrite/trial`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/session` | Create or restore anonymous session |
| GET | `/status` | Retrieve remaining trial attempts |
| POST | `/generate` | Upload CV and generate tailored CV |
| GET | `/attempts/:attemptId` | Check generation status |
| GET | `/rewrites/:rewriteId` | Retrieve generated CV |
| PATCH | `/rewrites/:rewriteId` | Edit generated CV |
| GET | `/rewrites/:rewriteId/export/:format` | Export PDF or DOCX |

### Generation request

`POST /generate`

Content type: `multipart/form-data`

Required headers:
- `Idempotency-Key`
- `X-CSRF-Token`
- `X-Turnstile-Token`

Request fields:

| Field | Description |
|---|---|
| `cvFile` | PDF or DOCX file |
| `job` | JSON string containing title, company and description |

The backend validates the document, reserves an attempt atomically and generates the tailored CV.

Replayed requests with the same idempotency key do not trigger another generation.

## 3. Environment Variables

### Backend (Railway)

| Variable | Purpose |
|---|---|
| `CV_TRIAL_ALLOWED_ORIGINS` | Approved frontend origins |
| `CV_TRIAL_TURNSTILE_SECRET` | Cloudflare Turnstile secret |
| `CV_TRIAL_FINGERPRINT_SECRET` | Device fingerprint HMAC secret |
| `CV_TRIAL_CSRF_SECRET` | CSRF token secret |
| `CV_TRIAL_RATE_LIMIT_SECRET` | Rate-limit identifier HMAC secret |

Generate separate secrets using:

```bash
openssl rand -hex 32
```

### Frontend

```env
VITE_CV_TRIAL_TURNSTILE_SITE_KEY=
```

### Existing environment dependencies

- `CORS_ORIGINS`
- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- Existing MongoDB connection configuration.

Never expose backend secrets through frontend environment variables.

## 4. Trial Configuration

Located in `config/cvRewriteTrial.js`.

| Setting | Value |
|---|---|
| Campaign | `cv-rewrite-launch-v1` |
| Maximum attempts | 2 |
| Session lifetime | 30 days |
| Generated CV retention | 24 hours |
| Session cookie | `__Host-qnd_cv_trial` |

Do not change the campaign identifier during normal deployments.

## 5. Security Controls

- HMAC-based device recognition.
- Secure HTTP-only anonymous session cookies.
- CSRF protection on state-changing requests.
- Cloudflare Turnstile verification.
- MongoDB-backed IP and subnet rate limits.
- Atomic MongoDB trial-attempt reservation.
- Idempotency and request replay protection.
- Isolated PDF/DOCX parsing.
- Temporary result ownership and expiry checks.
- Private CV processing without Cloudinary uploads.

Device fingerprinting is probabilistic and cannot guarantee one allowance per human.

## 6. Database Models

| Model | Responsibility |
|---|---|
| `CvRewriteTrial` | Device identity and allowance |
| `CvRewriteTrialSession` | Anonymous sessions |
| `CvRewriteTrialAttempt` | Generation attempts and idempotency |
| `CvRewriteTrialRateLimit` | IP/subnet rate limits |
| `AnonymousCvRewrite` | Generated CV results |

Create all required unique and TTL indexes through a controlled database migration.

MongoDB transactions must be supported.

## 7. Deployment Notes

Before enabling the trial:

- Configure Railway secrets and Cloudflare Turnstile.
- Verify trusted client IP handling through Railway.
- Create database indexes and verify transactions.
- Test concurrent requests and duplicate idempotency keys.
- Verify session cookies across frontend/API domains.
- Test result ownership, expiration and exports.
- Confirm existing authenticated CV Rewrite functionality remains unaffected.

**Important:** Trial allowances are enforced per recognised device, not guaranteed per individual. Network controls and Turnstile provide additional abuse protection.

## Talent Testimonials & Credentials

Allows Talent users with an active paid subscription to collect professional testimonials and showcase certifications, awards, and achievements on their public portfolios.

### Features
- Generate secure testimonial request links that expire after 14 days.
- Allow clients, employers, colleagues, and collaborators to submit testimonials.
- Review, approve, reject, and delete testimonials.
- Store submissions as pending until approved by the Talent owner.
- Create, update, publish, and delete professional credentials.
- Support certification, award, and achievement records with optional verification URLs and dates.
- Display only approved testimonials and published credentials on public portfolios.

### API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/talents/portfolio-testimonials` | List testimonials with status filtering and pagination. |
| POST | `/api/talents/portfolio-testimonial-requests` | Generate a testimonial request link. |
| POST | `/api/talents/public/:username/testimonials/:token` | Submit a testimonial using a request link. |
| PATCH | `/api/talents/portfolio-testimonials/:id/approve` | Approve a testimonial. |
| PATCH | `/api/talents/portfolio-testimonials/:id/reject` | Reject a testimonial. |
| DELETE | `/api/talents/portfolio-testimonials/:id` | Delete a testimonial. |
| GET | `/api/talents/portfolio-credentials` | List credentials with status filtering. |
| POST | `/api/talents/portfolio-credentials` | Create a credential. |
| PATCH | `/api/talents/portfolio-credentials/:id` | Update a credential. |
| DELETE | `/api/talents/portfolio-credentials/:id` | Delete a credential. |

### Access & Security
- Testimonial and credential management requires Talent authentication and an active paid subscription.
- Public testimonial submissions require a valid, unused, unexpired request token and an eligible published portfolio.
- Request tokens are securely generated and stored as SHA-256 hashes.
- Each request link can be used only once.
- Input validation, honeypot protection, and ownership checks protect submissions and management operations.
- Credential expiry dates cannot precede issue dates.

### Database Models
- `TalentTestimonial` – Stores testimonial submissions and approval status.
- `TalentTestimonialRequest` – Stores hashed request tokens, expiry, and usage status.
- `TalentCredential` – Stores professional credentials and publication details.

### Key Files
- `controllers/talentPortfolioCredibilityController.js`
- `routes/talentRoutes.js`
- `models/TalentTestimonial.js`
- `models/TalentTestimonialRequest.js`
- `models/TalentCredential.js`
- `services/portfolioShareRevision.js`

## Talent Portfolio Engagement

Allows Talent users with an active paid subscription to configure how visitors interact with their public portfolios.

### Features
- Retrieve existing portfolio engagement settings.
- Enable or disable the public contact form.
- Configure portfolio interaction preferences supported by the engagement settings.
- Validate and normalize settings before saving.
- Update the portfolio share revision when settings change to keep shared portfolio links consistent.

### API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/talents/portfolio-engagement` | Retrieve the current engagement settings. |
| PUT | `/api/talents/portfolio-engagement` | Update and save engagement settings. |

### Access & Security
- Requires Talent authentication and an active paid subscription.
- Settings are restricted to the authenticated Talent account.
- Invalid settings are rejected before being saved.

### Key Files
- `controllers/talentPortfolioEngagementController.js`
- `routes/talentRoutes.js`
- `utils/portfolioEngagement.js`
- `models/Talent.js`

## Talent Portfolio Enquiries

Allows Talent users with an active paid subscription to receive and manage enquiries submitted through the contact form on their public portfolio.

### Features
- Enable or disable the public portfolio contact form.
- Collect visitor names, email addresses, and messages.
- View and manage enquiries in a private inbox.
- Filter enquiries by new, read, and archived status.
- Track unread enquiry counts.
- Support cursor-based pagination for efficient inbox loading.
- Protect public submissions with input validation and honeypot spam detection.
- Enforce ownership and paid-subscription checks.

### API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/talents/portfolio-engagement` | Retrieve portfolio engagement settings. |
| PUT | `/api/talents/portfolio-engagement` | Update contact form settings. |
| GET | `/api/talents/portfolio-enquiries` | Retrieve enquiries with status filtering and cursor pagination. |
| PATCH | `/api/talents/portfolio-enquiries/:id` | Update an enquiry's status. |
| POST | `/api/talents/public/:username/enquiries` | Submit an enquiry through a public portfolio. |

### Access & Security
- Engagement settings and inbox management require Talent authentication and an active paid subscription.
- Public submissions are accepted only when the portfolio is published, eligible, and its contact form is enabled.
- Enquiries are restricted to their respective portfolio owners.
- Input validation and honeypot protection help prevent invalid and automated submissions.
- Enquiry records use indexed queries for efficient filtering and pagination.

### Database Model
- `TalentEnquiry` – Stores visitor contact details, messages, enquiry status, and timestamps.

### Key Files
- `controllers/talentPortfolioEngagementController.js`
- `routes/talentRoutes.js`
- `models/TalentEnquiry.js`
- `utils/portfolioEngagement.js`
- `services/publicTalentAccess.js`

## Talent Custom Domains

Allows Talent users with an active paid subscription to connect a custom domain to their QNDUIT public portfolio using Cloudflare for SaaS.

### Features
- Connect a custom hostname to a Talent public portfolio.
- Automatically register hostnames with Cloudflare.
- Provide required DNS ownership and SSL validation records.
- Verify domain ownership and track SSL provisioning.
- Serve public portfolio profiles, metadata, and CVs through the connected domain.
- Disconnect domains and release hostname claims.
- Restrict each Talent account to one connected domain and prevent duplicate hostname claims.

### API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/talents/custom-domain` | Retrieve the connected domain and subscription eligibility. |
| POST | `/api/talents/custom-domain` | Register a custom domain with Cloudflare. |
| POST | `/api/talents/custom-domain/verify` | Check domain ownership and SSL activation status. |
| DELETE | `/api/talents/custom-domain` | Disconnect the custom domain. |
| GET | `/api/talents/custom-domain/public-domain` | Retrieve the public portfolio through the custom domain. |
| GET | `/api/talents/custom-domain/public-domain/metadata` | Retrieve public portfolio metadata. |
| GET | `/api/talents/custom-domain/public-domain/cvs/:cvId` | Retrieve a public CV through the custom domain. |

### Access & Validation
- Domain management requires Talent authentication.
- Connecting and verifying a domain requires an active paid Talent subscription.
- Public domain requests resolve through the HTTPS request origin and require an active, claimed domain and eligible published portfolio.
- Only one domain can be claimed per Talent account, and each hostname can only be claimed once.
- Domain activation requires successful hostname verification and SSL activation.

### Database Model
- `TalentCustomDomain` – Stores hostname ownership, Cloudflare registration, DNS records, verification status, SSL status, and activation details.

### Key Files
- `controllers/talentCustomDomainController.js`
- `routes/talentCustomDomainRoutes.js`
- `models/TalentCustomDomain.js`
- `services/cloudflareSaasService.js`
- `services/talentPublication.js`
- `utils/normalizeDomain.js`

## Talent Portfolio Versions

Allows Talent users with an active paid subscription to create multiple targeted portfolio versions for different job roles using existing profile and Resume data.

### Features
- Create, update, publish, unpublish, and delete portfolio versions.
- Set a unique title, URL slug, target role, and introduction.
- Select projects, skills, experience, and education independently for each version.
- Publish versions through dedicated public URLs.
- Generate, revoke, and validate secure, time-limited unlisted sharing links.
- Select which projects appear on the main public portfolio.
- Include approved testimonials and published credentials in public versions.

### API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/talents/portfolio-versions` | List portfolio versions. |
| GET | `/api/talents/portfolio-versions/projects` | Get available content for selection. |
| POST | `/api/talents/portfolio-versions` | Create a version. |
| PATCH | `/api/talents/portfolio-versions/:id` | Update a version. |
| POST | `/api/talents/portfolio-versions/:id/publish` | Publish a version. |
| POST | `/api/talents/portfolio-versions/:id/unpublish` | Unpublish a version. |
| DELETE | `/api/talents/portfolio-versions/:id` | Delete a version. |
| GET | `/api/talents/public/:username/portfolio-versions/:slug` | Retrieve a published version. |
| POST | `/api/talents/portfolio-versions/:id/unlisted-link` | Generate an unlisted link. |
| DELETE | `/api/talents/portfolio-versions/:id/unlisted-link` | Revoke an unlisted link. |
| GET | `/api/talents/unlisted/:token` | Access an unlisted version. |
| GET | `/api/talents/portfolio-display` | Get main portfolio project selections. |
| PUT | `/api/talents/portfolio-display` | Update main portfolio project selections. |

### Access and Validation
- Management and sharing require Talent authentication and an active paid subscription.
- The main public portfolio must be published before publishing targeted versions or generating unlisted links.
- Publishing requires a target role, an introduction of at least 20 characters, and at least one selected project.
- Selections are validated against existing profile and Resume records.
- Unlisted links use hashed tokens, expiry, and revision checks.

### Database Models
- `TalentPortfolioVersion`
- `TalentPortfolioDisplay`
- `Talent`
- `Resume`
- `TalentTestimonial`
- `TalentCredential`

### Key Files
- `controllers/talentPortfolioVersionController.js`
- `routes/talentRoutes.js`
- `models/TalentPortfolioVersion.js`
- `models/TalentPortfolioDisplay.js`
- `utils/talentPortfolioVersions.js`
- `services/publicTalentAccess.js`
- `services/portfolioShareRevision.js`

#### Public portfolio metadata for the Cloudflare Worker

Send an unauthenticated `GET /api/talents/public/:username/metadata` to the
QNDUIT API origin, with the username URL-encoded. The local Vite HTML handler
uses this same route. A published portfolio returns `200` and the following
shape. This example uses synthetic values.

```json
{
  "noindex": true,
  "title": "Example portfolio",
  "description": "Selected projects and case studies.",
  "imageUrl": "https://images.example.com/portfolio-preview.webp"
}
```

`title` and `description` always resolve to strings. Missing overrides and
ineligible accounts use the QNDUIT title and description from the site’s
default document metadata. `imageUrl` is an approved public image URL or
`null` when no image applies. QNDUIT has no default social image. Resolve an
allowed root-relative image path against the public portfolio origin before
writing `og:image`. Escape text and attribute values when inserting them into
the document.

`noindex` is a boolean. A saved opt-out remains effective after paid expiry
and the metadata response includes `X-Robots-Tag: noindex` when it applies.
Expired paid eligibility uses the default title and description and returns
`imageUrl: null` while the portfolio remains published. Hidden, unpublished
and unknown portfolios return `404` with `{"message":"Public profile not found."}`.
The endpoint sends `Cache-Control: private, no-store` on both outcomes.

The public portfolio data API and the active custom-domain equivalents under
`/talents/custom-domain/public-domain` keep their existing access rules and
apply the same indexing preference. The Worker must emit the directive on
the initial HTML response. If a hosted sitemap lists portfolios, exclude
opted-out portfolios there too.

Portfolio version unlisted links use these endpoints:

| Method and path | Access | Result |
| --- | --- | --- |
| `POST /talents/portfolio-versions/:id/unlisted-link` | Eligible Talent owner | `201` and `{ success, path }`. Creates or replaces the link for one saved draft or published version. A visible main portfolio is required. Copy the returned path at creation. |
| `DELETE /talents/portfolio-versions/:id/unlisted-link` | Eligible Talent owner | `204` for an owned version. Revocation is idempotent. |
| `GET /talents/unlisted/:token` | Public | `200` with the selected version or `404` when unavailable. HEAD uses the same access decision. |

Owner requests use the existing Public Listing entitlement. Ineligible owners
receive `403` and foreign or missing versions return `404`. Creation can
return `409` if the main portfolio is unavailable or the version changed
during generation. Link creation preserves the version’s public publication
status. Tokens are opaque bearer credentials and only their hashes are
stored. A link expires by the end of the subscription period in which it
was generated. Revoked, edited, hidden and expired links return `404` from
both the page and the API. Edits to shared content invalidate prior links at
commit, including profile, resume and project saves, main project selection,
appearance, engagement, and published credibility content.

The frontend path is `/portfolio-share/view/:token`. Local Vite checks the
public API before serving the SPA shell and sends `Cache-Control: private,
no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`.
Production cPanel needs a dynamic route before its SPA fallback that uses
the same API access decision and returns the same status and headers.
Keep this path out of listings, sitemaps, shared caches and access logs.
The current static rewrite alone cannot enforce the page’s HTTP status.

For example, a Talent applying to an Admin job sends `POST /api/applications/apply` with a bearer token and JSON `{"jobId":"<job-id>","source":"admin"}`. Successful creation returns an application object; invalid identity, source or eligibility is rejected. Error responses generally include a `message` and may include `success: false`; exact statuses and payloads vary by controller. Do not infer unrestricted access from an endpoint's name.

## Blog API

Blog routes use `/api` as their prefix. Public routes need no credentials; Admin
routes require the existing active Admin Bearer session before multipart parsing.
Existing static articles `/blog/1`–`/blog/9` are retained separately from MongoDB
ObjectId blog records. Admin Blog Management is `/admin-dashboard/blog`.

| Endpoint | Contract |
| --- | --- |
| `GET /api/blog?page=1&limit=10` | Published posts only; newest publication first with descending ID tie-breaker. |
| `GET /api/blog/:id` | Published detail; missing, malformed or draft IDs return 404. |
| `GET /api/admin/blog?page=1&limit=10` | All statuses, newest creation first. |
| `GET /api/admin/blog/:id` | Fresh saved fields and revision, including Drafts. |
| `POST /api/admin/blog` | Multipart creation; returns 201 with `{ success: true, post }`. |
| `PATCH /api/admin/blog/:id` | Multipart edit; returns 200 with `{ success: true, post }`. |
| `DELETE /api/admin/blog/:id` | JSON `{ "revision": <non-negative integer> }` only; permanently deletes a database post and returns 200 `{ success: true, id }`. Active Admin required. |
| `PATCH /api/admin/blog/:id/publish` | Empty body or `{}`; atomically publishes a Draft. Repeating preserves the publication timestamp. |

Lists return `{ success: true, data: [...], pagination: { page, limit, total,
totalPages } }`; defaults are page 1/limit 10, maxima page 10000/limit 50. Only
`page` and `limit` query fields are accepted; empty results have totalPages 1.
Public posts expose `id`, `title`, `excerpt`, `category`, `author`, cover `image`
URL and `publishedAt`; detail adds `content`. Admin posts also include `content`,
`status`, `revision`, `createdBy`, `createdAt`, `updatedAt`; neither exposes cover
storage IDs. The public frontend requests six records per page and retains the
original featured article and static content during service failures.

Create requires plain-text `title` (1–200 characters), `excerpt` (1–500),
`category` (1–80), `author` (1–120), `content` (JSON block array) and one
`coverImage` file. Optional `status` is `draft` (default) or `published`. Drafts
require the same complete article fields. Edit requires all five article fields
plus the saved nonnegative integer `revision` (canonical decimal string in
multipart); `coverImage` is optional. Omitting a replacement retains the current
cover. Cover removal is unsupported. Identity, ID, status and timestamp fields
are rejected on edit; publication changes use the separate publish endpoint.

Content has 1–200 blocks, at least one text block and at most 100000 characters
total. Text blocks allow 1–10000 characters and no HTML. Supported shapes are
`{type:"paragraph"|"heading"|"quote",text:"..."}` and
`{type:"image",src:"https://res.cloudinary.com/<cloud>/image/upload/..."}`.
All blog image URLs use the same policy: HTTPS public Cloudinary image/upload
delivery, no URL credentials, query strings or fragments. Authenticated/private,
raw/fetch delivery and token-bearing URLs are rejected. Unsafe previously stored
cover/content causes a generic 503 from public listing/detail without echoing
URLs or tokens; authorized Admins can load legacy article fields to repair them.

Covers accept JPEG/PNG up to 10 MiB and 40 megapixels, with matching MIME/name,
signature and decoding checks. They are auto-oriented, metadata-stripped,
resized within 2400×2400 and re-encoded before upload through the shared
Cloudinary client. Existing covers are retained; only this operation's new asset
is eligible for cleanup on a definite failure. Uncertain DB outcomes retain it.

Creator/creation date, ID and publication timestamp are server-controlled.
Edits atomically compare/increment revision; publication increments it once.
Legacy missing revisions read as zero. Conflicts return 409 and require reload.
Creation has no idempotency key: every ambiguous 5xx (including 502), lost
acknowledgement or invalid success response keeps the client write lock. No
uncertain write is automatically retried. Creation requires explicit refreshed
list review; editing requires explicit saved-record reload before another write.
The current API has no verified 5xx pre-write rejection code, so provider 502
responses are conservatively treated as uncertain too.

Errors use `{success:false,message,errors?}`: validation 400, auth 401/403,
not-found 404, revision conflict 409, oversize cover 413, provider failure 502,
unconfirmed/unavailable operation 503. Admin responses use private/no-store;
public responses use no-store. Deletion returns 404 for missing/already-deleted posts and 409 for a stale revision; legacy missing revisions match zero. Cloudinary covers and inline images are retained, and static articles 1–9 are unaffected. Admin deletion loads fresh details before confirmation; conflicts or uncertain outcomes require a read-only refresh and fresh confirmation, with no automatic retry. Confirmed deletion refreshes the list/count and reconciles an emptied final page. Already-loaded public pages may retain content until refetched; subsequent API detail requests return 404. No unpublish or scheduling API is included.

The `blogposts` model disables automatic collection/index provisioning. Review
`{status:1,publishedAt:-1,_id:-1}` and `{createdAt:-1,_id:-1}` before rollout;
no production provisioning or migration is performed by this feature. Compatible
backend/frontend releases are required.

Retained frontend regression coverage uses synthetic data and mocked requests:

```sh
node --test src/components/utils/adminBlog.test.js src/components/utils/publicBlog.test.js
```

These tests do not establish real MongoDB/Cloudinary delivery. Browser/provider/
deployment verification remains separate. Backend regression suites and fixtures
were removed by explicit owner choice after their final run; backend automated
coverage is no longer included. The backend npm test script remains a failing
placeholder. Temporary EN500F browser infrastructure was also removed.

## Activity, discovery and Support contracts

These production contracts and operational prerequisites are retained from the
former backend documentation. Their consolidation does not change API behavior.

### External application recording and readiness

`POST /api/applications/external-activities` requires an authenticated active
Talent. Body: `{jobId:"<ObjectId>",source:"employer"|"admin",intentId:"<UUID v4>",
expectedDestination:"<exact destination URL>"}`. Client actor/poster IDs and dates
are not accepted. Server-selected job data supplies ownership and destination;
the expected destination must match byte-for-byte, including query encoding and
fragments. The server does not fetch that URL. Availability uses the existing
published, strictly nondeleted, Lagos-deadline and External-configuration checks.

Use a fresh intent for each deliberate activation; preserve the same UUID and
payload for retries and lost acknowledgements. New records return 201; matching
replays return 200 with `replayed:true`; conflicting reuse or a changed destination
returns 409 with distinct codes. Replay precedes checks of later job edits/removal.
Server `clickedAt` records an Apply activation, never application completion.
Internal applications, applicant counts and notifications are unaffected.

Automatic collection/index creation is disabled. Before enabling callers, an
operator must explicitly select the intended database through
`EXTERNAL_ACTIVITY_DATABASE_URI` and run from `backend/`:

```sh
node src/scripts/provisionExternalApplicationActivity.js
```

This command loads no `.env` and starts no application/providers. It creates only
the collection and declared indexes additively; it never drops indexes. Existing
duplicates/incompatible definitions require separate resolution. Required
recording protection is the nonpartial, nonsparse unique
`external_activity_talent_intent_unique` index on `{talentId:1,intentId:1}` with
simple collation. Every recording request checks it without caching; missing
collection/protection or unavailable index inspection returns 503
`EXTERNAL_ACTIVITY_NOT_READY` before insertion. Never remove protection while
callers are active. The deterministic SHA-256 Talent/intent `_id` additionally
protects in-flight concurrency; it does not bypass readiness checks.

The declared Talent/time index supports history. The additive
`external_activity_source_time` index `{source:1,clickedAt:-1,_id:-1}` supports
Admin reads. `external_activity_employer_figures` is nonunique on
`{posterId:1,posterType:1,source:1,jobId:1,talentId:1}`. Rerun the same provisioning
command before the relevant rollout, then deploy the backend endpoint before its
frontend caller. These read indexes introduce no additional recording-readiness
gate. No provisioning is performed by this README or repository cleanup.

### Talent feed and analytics boundaries

`GET /api/applications/activity-feed` requires Talent authentication. Queries:
`q` is literal case-insensitive search (maximum 200 characters); `type` is
`all|internal|external`; `source` is `all|employer|admin`; `page` defaults to 1,
maximum 100000; `limit` defaults to 20, maximum 50. All records are scoped to the
authenticated Talent before combining/filtering and global pagination. Ordering
is `occurredAt DESC,id DESC`; pagination returns page, limit, total and totalPages.

Internal rows retain existing statuses and appliedAt/createdAt fallback. External
rows group by job and source and use the latest complete event selected by
`clickedAt DESC,_id DESC`, with lifetime `totalOpens`. Search examines that latest
snapshot/destination, not older events, and does not reduce totalOpens. Stable
External identities are `external:<source>:<jobId>`. Totals count Internal rows
plus External groups, not individual clicks. Removed/closed jobs retain history;
current source-specific existence controls View Job availability. Response fields
are allowlisted (identity, kind/source/label, job existence, time, status,
destination/image and display fields); External rows have no Internal status.
Recorded destinations are copied exactly and opened only as validated HTTP(S)
links. Feed errors return 503 rather than partial history. Offset pages can move
as activity arrives. The default my-applications response remains Internal-only.

`GET /api/applications/my-applications?summaryOnly=true` returns `success`,
`totalApplications` (both Internal collections), `externalJobGroups` (distinct
job/source pairs) and `externalOpens` (individual events). These lifetime counts
are owner-scoped and independent of feed filters or current job existence.
Failures return 503; responses are private/no-store, never fabricated zero totals.

### Employer and Admin activity figures

`GET /api/jobs/my-jobs` adds per-job `externalTalents` and `externalClicks` in one
batch, with zero defaults. `GET /api/applications/employer?summaryOnly=true` adds
global distinct Talents and all-event counts; global distinctness is not a sum of
per-job distinct counts. Both first match authenticated poster ID,
`posterType:Employer,source:employer`. Removed/closed/edited jobs retain history.
Only counts and batch job IDs leave aggregation; event identities/destinations
remain private. Existing Internal totals, applicant counts and sorting retain
their meanings. Responses are private/no-store; failures do not manufacture zeros.

`GET /api/admin/posted-jobs/external-activities` requires an active Admin and fixes
source to Admin. It is global across Admin posters. Query: literal `q` (max 200),
optional jobId, page 1–100000 and limit 1–50 (default 20). Client source/owner
overrides are rejected. Filters precede pagination; ordering is
`clickedAt DESC,_id DESC`. Output includes only activity/source/time/destination,
Talent ID/current name or unavailable fallback, and recorded job display fields.
Removed entities retain audit history. `summary:{externalTalents,externalClicks}`
uses the same filtered aggregation across all pages; clicks equals pagination
total. `summaryScope:{source:"admin",q,jobId}` describes that scope. No Internal
application counts are included.

Private polling remains owner/token/filter-scoped: nonoverlapping 15-second
visible/online reads, focus/reconnect wake, cancellation, failure backoff up to
60 seconds and shared 429 cooldowns. Initial failures display unavailable figures;
refresh failures retain figures only for the same owner/filter. Account changes
discard stale private responses; Talent/Admin sessions remain independently
scoped. Mutations are never queued/replayed by polling. Lifetime aggregates still
scale with matching history; local synthetic index evidence is not a production
performance guarantee. Review representative query plans before rollout; no
automatic index reconciliation or additional analytics provisioning is implied.

### Authenticated Explore Talents filters

`GET /api/gen/search?userType=talent` accepts scalar `skill` and `category`, each
at most 200 trimmed characters. Empty values disable filters; repeated/non-string
or oversized values return 400. Skill matches an exact Talent.tags value OR
Resume.skills[].title; category matches an exact Talent.categories member.
Matching ignores case and surrounding whitespace, preserving internal spacing,
punctuation and literal regex characters. No stemming, substring/alias expansion
or comma splitting occurs. Skill AND category AND the existing filters apply
before pagination/counting; Resume duplicates do not duplicate Talents.

Portfolio project skills are excluded. Existing name/title keyword behavior,
mixed search and public discovery remain unchanged. Visibility requires
showProfile=show, verified and not suspended; public subscription eligibility is
not required. Existing projection remains allowlisted; CV/Resume/private matching
fields are not exposed. Filter changes reset pagination and participate in
owner/token request cancellation. Review Resume.talent lookup/index coverage
before scaling; this feature introduces no index provisioning.

### Support attachments, private delivery and recovery

Support replies accept message text up to 10000 characters and up to five
JPG/JPEG/PNG files, at most 10000000 bytes per file and 25000000 bytes total.
Multipart fields are `message`, `clientReplyId` (16–128 URL-safe letters/digits/
underscore/hyphen) and repeated `attachments`; JSON text-only requests support
the same key. File-only replies are allowed. Legacy text-only clients without
keys remain compatible; deduplication requires a stable key. Structural image,
extension, count, individual/combined size and request limits are enforced; this
is not antivirus scanning or a full decoder.

`GET /api/support/tickets/:ticketId/replies/:replyId/attachments/:attachmentId`
serves authorized downloads (`?view=1` for inline). Every read checks authenticated
ownership or active Admin access. Suspended owners retain narrow Support access;
Employer messaging subscriptions do not gate Support. Email-only legacy tickets
are not assigned ownership; legacy dates/history remain unchanged. DTOs expose
only attachment id/name/mime/size, never provider URLs, storage keys or checksums.
Browsers fetch authenticated bytes and use temporary blob previews.

`SupportReplyOperation` reserves a hash of ticket/actor ID/role/client key through
its default unique `_id` index, with majority write concern before uploads. No
extra TTL/index is required. Fingerprints cover trimmed text and validated file
name/type/size/SHA-256; reuse with different content is rejected. Atomic append
guards preserve all existing replies/status. Keep the same key/text/file snapshot
through uncertain sends and retries; a deliberate new reply uses a fresh key.

Confirmed precommit failures discard only their own uploads; confirmed commits
remove temporary staging but retain assets. Unknown upload/DB outcomes retain
assets, intent files and operation records. An absent read is not proof of
noncommit. Pending retries do not reupload; stored majority-read confirmation can
resolve an operation. Only a confirmed failed operation with discarded assets
can be reclaimed. Never delete an uncertain operation to unblock retry: there is
no timeout lease or automatic destructive cleanup. Support assets are outside
the message recovery worker; ticket deletion does not delete committed assets.

Disabled by default. Enable only with `SUPPORT_ATTACHMENTS_ENABLED=true`,
`SUPPORT_ATTACHMENT_STORAGE=cloudinary`, existing Cloudinary credentials and
`SUPPORT_ATTACHMENT_DIR` as a private absolute path outside the app. Keep Support
and messaging staging directories separate and nonnested; preserve staging and
operation records across restarts. Storage uses shared authenticated raw/private
delivery with server-side streaming and redirects disabled. Real provider
permissions, durable staging and interrupted-operation reconciliation require
separate environment verification; mocked evidence does not establish readiness.

## Data and operational readiness

| Models                                                                                             | Main relationships and purpose                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Talent`, `Employer`, `Admin`, `Resume`                                                            | Account identity, role/status/verification, profiles and Talent resume data.                                                                                        |
| `Job`, `AdminJob`                                                                                  | Separate Employer and Admin job collections; Admin job `postedBy` references the authenticated Admin.                                                               |
| `JobApplication`, `AdminJobApplication`, `SavedJob`                                                | Talent-to-job relationships. Admin applications carry source, job, applicant, posting Admin, status and timestamps; they do not include a profile snapshot.         |
| `TalentPayment`, `EmployerPayment`, `TalentSubscription`, `EmployerSubscription`                   | Payment and plan records used to derive access and invoice evidence.                                                                                                |
| `SubscriptionLifecycle`, `SubscriptionCharge`, `SubscriptionCancellation`, `SubscriptionDowngrade` | Activation serialization and audit records. `SubscriptionConfirmation`, `SubscriptionEmailGate`, `SubscriptionEmailAttempt` track confirmation or invoice delivery. |
| `Message`, `MessagePresence`, `Notification`                                                       | Participant messages and attachments, presence and in-app notifications.                                                                                            |
| `SupportTicket`, `Follow`, `EmployerTalentFollow`, `Meeting`, `ProfileView`                        | Support ownership, follow relationships, meeting records and profile views.                                                                                         |

Indexes are part of operational setup, not just schema declarations. Several schemas explicitly disable automatic index/collection creation. Before rollout, inspect existing collections, data and indexes; arrange a reviewed migration, check duplicate keys and never blindly drop or synchronize production indexes. Notable requirements include:

- `Message`: unique partial `{ sender: 1, senderModel: 1, clientMessageId: 1 }` where `clientMessageId` has BSON type `string`, plus declared timeline and unread indexes.
- `AdminJob`: `{ isDeleted: 1, createdAt: -1, _id: -1 }`.
- `AdminJobApplication`: unique `{ jobId: 1, applicantId: 1 }` and `{ applicantId: 1, createdAt: -1 }`.
- `SubscriptionConfirmation`: `{ status: 1, nextAttemptAt: 1, _id: 1 }`; its `_id` is the event's unique key.
- `SupportTicket`, `Notification`, `ProfileView`, follow and application models declare additional access, uniqueness or reconciliation indexes. Review their schemas and operational requirements before enabling features.

Confirm collections and indexes exist before enabling dependent workflows. Recovery or readiness cannot be inferred from a successful server start. MongoDB transactions are required for subscription activation, Admin-job applications and other transactional paths. Test backups, configuration, provider sandbox behavior, authorization and recovery separately before deployment. Coordinate compatible frontend/backend releases and verify the served assets and live behavior afterward.

## Verify the installation

| Check             | What to verify                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend           | The server starts from `backend/`, connects to the intended MongoDB instance and listens on the configured port.                                     |
| Frontend          | Vite starts from the repository root and displays the application.                                                                                   |
| Browser requests  | The Network panel shows requests reaching the intended local API without CORS errors.                                                                |
| Transactions      | The MongoDB deployment supports transactions before testing subscription activation or Admin-job applications.                                       |
| Optional features | Check the required indexes, storage and provider credentials for the feature being tested. A successful server start alone does not prove readiness. |

## Contributing

### EN500N portfolio analytics

Portfolio Analytics is at `/talent-dashboard/portfolio-analytics`. The existing
active, evidence-backed Talent Public Listing entitlement gates all reporting.
The free preview links to `/talent-dashboard/my-plan`, matching My Packages in
the sidebar and reusing its current-plan display and existing payment flow.
Collection supports published free and paid portfolios worldwide, with no country
filter. No payment, publication or messaging entitlement has been broadened.

Privacy integration is required; updating policy text alone does not grant
permission. The portfolio-specific consent panel has been removed. There is no
existing site-wide preference manager in this repository. New clients therefore
send no analytics by default. They do not treat the retired
`qnduit:analytics-consent` localStorage value as a current permission grant. An
earlier explicit `denied` value remains an opt-out: the site-wide manager must
migrate/clear that refusal only following a deliberate new user choice.
Medi's policy updates must be coordinated with the first-party preference manager
integration and the deployment's applicable lawful-basis assessment.

The integration point is a synchronous, cached first-party API:

```js
window.qnduitPrivacy = {
  getPortfolioAnalyticsDecision() {
    return {
      activity: true, // Approved collection of visits and engagement.
      browser: true,  // Separate permission for persistent browser measurement.
      basis: 'consent',
      reference: 'privacy-manager-v1', // Bounded reference to actual consent evidence.
    };
  },
};
window.dispatchEvent(new Event('qnduit:privacy-changed'));
```

This example is an interface contract, not permission to install an unconditional
grant. The real manager must validate scope, validity, withdrawal and the actual
consent record. Return `{ denied: true }` or `{ activity: false }` to suppress all
tracking. Set `browser: false` to prohibit persistent identification. A missing,
throwing or unestablished decision never supplies consent. Dispatch the change
event when a preference changes; an eligible visible portfolio then attempts its
navigation-scoped visit. DNT/GPC override both consent and exception decisions.
The manager owns withdrawal UI and cleanup of any retained browser identifier.

A documented applicable exception can instead be enabled by the operator:

- `PORTFOLIO_ANALYTICS_ACTIVITY_EXCEPTION_REF`: reference to an actual assessment
  covering non-persistent activity collection.
- `PORTFOLIO_ANALYTICS_BROWSER_EXCEPTION_REF`: reference to an actual assessment
  covering both activity and persistent distinct-browser measurement.

References use 1–120 ASCII letters, digits, dots, underscores, colons or hyphens.
They are public policy references, not secrets or full legal documents. Keep the
supporting assessment outside the repository and make it applicable to the
intended worldwide deployment. Neither variable is set by this implementation.
Do not set them merely because the project owner approved analytics. The public
portfolio and authorized Employer CV DTOs expose these references; the server verifies exception-backed
events against its matching configured reference. A manager can also return
`basis: 'exception'` and the matching reference. A configured browser exception
must not override an explicit `browser: false` preference.

These browser decisions are client assertions, as with ordinary analytics consent
integration, not cryptographic proof of consent or human activity. The integration
must be trusted first-party code. Ingestion still validates input, publication,
rate limits, privacy headers and membership independently.

Two measurement modes share the event collection:

- `activity`: in-memory navigation/event UUIDs only, no persistent browser ID,
  no stored `visitor` field. Counts observed loads/interactions, never unique
  browsers. No cookies, localStorage analytics identifiers, fingerprints or
  IP-derived identity are used by this mode.
- `browser`: only after a valid scoped decision or configured applicable exception,
  reuse the existing random browser identifier with its 90-day expiry. Store only
  a portfolio-scoped keyed HMAC derivative server-side. Distinct measured browsers
  are deduplicated across the entire selected period, not by summing daily counts.

New events include `version: 2` and a measurement mode. Historical consent-backed
events without a version remain readable, retain their original deduplication
keys, and appear as historical consented browser coverage. No backfill, deletion,
identity conversion or migration is performed. The chart includes visits from
both modes, but its browser series excludes activity-only visits. Missing browser
coverage is not inferred or fabricated. Different devices, cleared storage and
identifier expiry can split one person's activity across browser counts.

Metrics: visible successful public portfolio loads; details opened once per
project/navigation; project-link activations; historical contact activations; eligible
CV fetches followed by initiating the browser save; and bounded referral categories.
Missing referrers are labelled Direct / unknown. No raw IP, full referral URL,
visitor account ID or fingerprint is stored in analytics. Owner account IDs scope
records and are not visitor identity. Authenticated owners are excluded server-side.
Failures are nonblocking, do not retry automatically, and can undercount activity.

The newly introduced public Message Talent button is no longer displayed.
Contact-click measurement remains an unresolved charter item pending an approved
public contact action. Historical contact events remain compatible with ingestion
and aggregation, but are not reported on the paid dashboard. Existing messaging
routes, recipient validation, sign-in continuation and employer restrictions remain
unchanged. CV attempts are not proof of completed downloads; previews and Open CV
do not count.

Operator setup (not performed automatically):

1. Provide `PORTFOLIO_ANALYTICS_SECRET`, a dedicated random secret of at least
   32 characters. Keep it stable; rotation splits browser identity coverage.
2. Provide `PORTFOLIO_ANALYTICS_STARTED_AT` as the actual first enablement timestamp,
   in UTC ISO format (`YYYY-MM-DDTHH:mm:ssZ` or with exactly three fractional digits).
   Preserve the historical value across releases. Missing/invalid/future values
   disable analytics. This is a global start date, not a portfolio's first visit.
3. Explicitly supply the intended local `MONGO_URI`, then run
   `node backend/scripts/provision-portfolio-analytics.js`. Never use production
   for local checks. This creates only analytics collection/indexes. Request-time
   readiness checks do not provision anything.

`portfolioanalyticsevents` uses deterministic `_id` upserts for retry/navigation
impression deduplication, an owner/time index and a 90-day TTL (`7776000` seconds).
New impression keys do not depend on the measurement mode, preventing a scope
change from creating a second navigation impression. Writes need no transactions.
Summaries use 7/30/90 UTC calendar-day windows and a five-second aggregation deadline.
TTL deletion is asynchronous; query windows independently exclude older records.

Endpoints: `POST /api/talents/public/:username/events` and authenticated
`GET /api/talents/portfolio-analytics?days=30`. Owner identity comes from the token,
not an owner selector. Public visibility, entitlement-selected project membership
and authenticated application-owned saved-CV access are revalidated. Contact events must
resolve a published Talent. A separate 30/minute/IP ingestion budget avoids
consuming the general API allowance; stores remain process-local. Validate proxy
configuration and shared enforcement before multi-instance deployment.

EN500M PR #80 remains unmerged. Later integration must preserve the analytics-key
callback in the DTO and hooks on its richer details/project links. Legacy rows
without stable saved IDs use source position, so reordering can change attribution.

Local tests (exclude these new test files from the eventual PR):

```
node --test backend/tests/portfolioAnalytics.test.js
node --test src/components/utils/portfolioAnalytics.test.js
```

The six unrelated untracked EN500M tests remain untouched; this baseline lacks
their unmerged implementation. Controller tests stub persistence and do not prove
actual MongoDB aggregation/concurrency/TTL, provider delivery or browser behavior.

Manual review uses only isolated local services, synthetic fixtures and port 5174.
Set `VITE_API_BASE_URL` explicitly; use the existing local same-origin proxy to
port 5000 because backend CORS permits production origins by default. Never use
port 5173, production credentials, live payments or Cloudinary operations.

1. Free Talent: verify preview and My Packages navigation; summary API denies data.
   Paid Talent: verify metrics/empty/errors, coverage, periods, keyboard and mobile.
2. Without a privacy integration/exception, verify no events or identifier reads.
   Use a local test preference-manager adapter: activity-only decisions must send
   automatic visible visits without reading/writing analytics browser storage.
   Browser-scoped permission should enable persistent measurement. Denial, DNT/GPC
   and withdrawal suppress subsequent sends. Old portfolio consent alone must not
   activate tracking. Test configured exception matching separately in isolation.
3. Repeat/rerender/reopen project details; verify one impression per navigation.
   Replay identical POSTs and confirm one event; reload produces a new visit while
   the permitted browser remains the same. Activity-only visits never inflate
   browser totals. Compare actual database and chart totals, including legacy rows.
4. Confirm no new Message Talent button appears on public profiles, and no contact
   metric or Message Talent-specific reporting appears on the paid dashboard.
   Verify existing messaging and employer restrictions still work. Check Date Range
   placement on mobile/desktop and keyboard access to About these metrics.
5. Test hidden/inactive/unverified portfolios, foreign projects, removed/ineligible
   CVs, bots and authenticated owner exclusion. Use local file stubs for successful
   CV saves; previews and fetch failures must not count. Block ingestion and confirm
   that links, content, messaging navigation and saves continue to work.
6. Verify actual MongoDB unique upserts, indexes, TTL expiry and date-boundary
   aggregation locally. Validate stored fields, coverage, rate limits and existing
   dashboard behavior. No fixture mutation or index provisioning was done as part
   of this implementation turn. Live provider/deployment integration remains deferred.


EN500N paid UI cleanup: the newly added public Message Talent action has been
removed. Existing messaging routes, sign-in continuation support and restrictions
are unchanged. Contact event ingestion and historical aggregation remain compatible,
but the paid dashboard no longer reports contact-click metrics. Contact engagement
is an unresolved charter item pending an approved public contact action. The free
preview marks it as not currently measured. The paid page retains concise,
keyboard-accessible metric help with the true collection start date; the 90-day
summary wording does not backfill unavailable activity.


### Employer-only CV access and download analytics

The legacy public CV APIs (`/api/talents/public/:username/cvs/:cvId` and `/file`)
now return generic 404 responses for every caller, without database lookups,
metadata, URLs or redirects. Public Talent DTOs no longer include CV records or
links, the public renderer ignores any stale CV payload, and bookmarked
`/:username/cv/:cvId` pages are inert unavailable pages with no CV fetch code.
Public analytics ingestion rejects `cv_download`; historical events remain stored
and included in their existing totals until their 90-day retention expires.

Caller inspection found the functioning Employer workflow uses only
`GET /api/applications/:applicationId/cv`, not those legacy public routes. Talent
creation/upload/editing/preview through authenticated private Resume management
also does not depend on the retired routes and is unchanged. The shared
`publicCvAsset` validator remains available for existing legitimate callers.

The Employer dashboard and Applicants page both reuse `RecentApplication.jsx`.
Preview resolves the current selected CV through the existing application-owned
GET, then fetches the file into the existing PDF viewer. Preview issues no receipt
and records no analytics. Download Resume uses that same resolver with
`purpose=download`, validates the fetched file, and initiates the browser save.
Only then does it send a nonblocking completion notification to:

```
POST /api/applications/:applicationId/cv-download-events
```

Both endpoints preserve the existing Employer-job source, authentication, Employer
role, application ownership and non-archived-application checks. No additional
subscription, public-profile visibility or public-CV entitlement is required for
Employer CV access. Existing general API rate limiting remains in effect. The
original controller export is retained for existing imports; CV-specific behavior
is shared by `employerCvController.js`.

A ten-minute, HS256-signed receipt binds the requested application, authenticated
Employer, server-derived applicant Talent, opaque CV version and unique download
nonce. Receipts are supplied only on download intent and contain no asset URL.
The completion endpoint rechecks application ownership/archive state and receipt
binding. It attributes events using `application.applicantId`, never a posted
Talent ID. Replaying a receipt uses the same atomic event `_id`. A CV replacement
after fetching cannot relabel that initiated save as the replacement version:
the signed original version is retained. An archived/removed application rejects
completion even with a previously issued receipt. There are no new transactions,
indexes or receipt collections.

The existing analytics collection gains optional `channel: employer-application`
and `cvVersion` fields. Employer completion events use activity-only measurement:
no Employer visitor ID, browser identifier, application ID or file URL is stored
in analytics. The source field is optional because a download has no referral
classification; it is not fabricated as direct traffic. Existing visit/referral
aggregation is unchanged. The paid Talent report's CV Download Attempts total
already aggregates these owner-scoped events alongside historical CV events.

Completion remains subject to the existing first-party privacy decision hook,
DNT/GPC, prior explicit refusal and matching documented exceptions. Even if browser
measurement is permitted, this notification never creates a browser identifier.
Without the privacy integration or applicable exception it sends nothing. No
worldwide exception is enabled by this change. Analytics configuration/readiness
failure never blocks an authorized CV download. A receipt is a client completion
signal, not proof of a completed saved file; the dashboard label remains CV
Download Attempts. Download initiation is not transactional with telemetry, so
closed tabs, failures and expired receipts can undercount. The endpoint does not
pretend it can independently prove a browser's save action.

**Remaining storage security blocker:** existing saved CVs use publicly delivered
Cloudinary `raw/upload` URLs. QNDUIT no longer discloses them through public CV
routes, but previously shared/cached provider URLs can remain accessible directly.
Closing application routes cannot revoke provider assets. Complete file-level
Employer-only enforcement requires an approved private/authenticated storage and
legacy-asset migration plan, including compatibility for Talent's private editor
and authorized Employer fetching. That cannot be silently changed while preserving
the existing URL-based workflow. No Cloudinary operations or production access
were performed. Do not describe the application-route fix as revoking existing
public provider URLs.

Local-only tests (exclude all new test files from the eventual PR):

```
node --test backend/tests/employerCvAnalytics.test.js backend/tests/portfolioAnalytics.test.js src/components/utils/portfolioAnalytics.test.js
```

Tests exercise authorized preview, receipt issuance without counting, successful
save notifications, failed/invalid fetch exclusion, incorrect role/Employer,
archived applications, public URL denial, duplicate-key races, receipt tampering,
expiry, CV replacement attribution and the existing paid report aggregation.
They stub persistence and file transport. Actual browser and MongoDB/provider
integration remain manual: use a local file-transport stub and an existing
application-linked Employer fixture, verify preview leaves totals unchanged,
Download Resume increments once, and retries do not increment again. Verify the
same tests for free/hidden Talent profiles without broadening Employer access.
Inspect event owner/channel/version and the paid report. Check Talent private CV
editing/upload/preview and existing dashboard regressions. All six unrelated
EN500M tests remain untouched; their unmerged dependencies are still absent.
Never use production services, live payments, Cloudinary or port 5173 for local
verification. No fixture records were created or changed during implementation.

The saved-candidates API also no longer returns its unused `resume.url` field.
Saving an arbitrary Talent does not establish application ownership. Caller
inspection confirmed Saved Candidates never used its `cvUrl` field for a preview
or download; profile, messaging and saved-list behavior remain unchanged. CV
file access therefore stays with the functioning application-owned flow.


### Saved Candidates Contact Clicks (EN500N)

The existing Employer Saved Candidates Send Message action now sends one
nonblocking analytics notification per activation before preserving the existing
messages navigation. No public profile button or messaging behavior was added.
The metric means an eligible activation, not a message sent or delivered.

Endpoint: `POST /api/employers/saved-candidates/:talentId/contact-click`.
The route reuses `protect`, `authorize("employer")` and `requireEmployerMessaging`.
The existing evidence-backed Silver/Platinum messaging rules are unchanged. The
handler also validates the request/ID, confirms the target belongs to the
requesting Employer's saved list, and verifies the Talent still exists. Missing
membership returns 404; failed role/entitlement checks cannot reach recording.
No public-publication requirement is added to this private dashboard action.

The fixed request is `{ activationId, measurement: "activity", basis,
policyReference }`. Permission comes from the existing first-party privacy hook or
matching configured exception. Missing/refused permission, prior explicit decline,
DNT/GPC and known bot signals suppress recording. It never creates or reads an
analytics browser identifier. Existing saved-list responses expose only nonsecret
policy references for the same hook; no site-wide privacy manager was implemented.

Records reuse PortfolioAnalyticsEvent with `type: contact_click`,
`channel: saved-candidates`, a random activation UUID, server timestamp, version 2
and activity-only measurement. No Employer identity, visitor identity, message,
contact details or referral source is stored. A keyed deterministic `_id` binds
Talent plus activation ID, so retries use atomic `$setOnInsert` while separate
activations remain countable. Existing indexes and 90-day TTL are unchanged; no
new index provisioning is required. The existing 30/minute/IP analytics ingress
budget covers this endpoint as well as public event ingestion.

Paid owner reporting returns `savedCandidatesContactClicks`, counting only this
channel within the same 7/30/90-day range. The dashboard shows Saved Candidates
Contact Clicks separately from public portfolio metrics and CV attempts. It does
not use the generic historical contact total, and exposes no Employer identity.
The free benefits preview describes the feature without returning analytics data.
This supersedes earlier notes describing contact engagement as unresolved.

Local test additions remain excluded from the PR:
`backend/tests/savedCandidateContact.test.js` and additions to the existing local
frontend analytics tests. Automated tests stub persistence; they do not claim
live contact recording or provider/messaging delivery passed.

### Completed local contact verification and deployment prerequisites

Manual Tests 10A, 10B and 10C passed in the isolated synthetic environment:

- **10C — messaging ineligible:** Send Message preserved existing navigation;
  the contact notification returned 403 with `EMPLOYER_MESSAGING_DENIED` and
  recorded no event. This ran before synthetic Silver eligibility was added.
- **10A — authorized activation:** with evidence-backed synthetic Silver access,
  a saved Talent and explicit activity-only permission, the notification returned
  204 and the paid Talent dashboard displayed one Saved Candidates Contact Click.
- **10B — privacy refusal:** navigation remained unchanged, no contact notification
  was sent, and the persisted contact count remained one.

Read-only database verification after 10B confirmed one `saved-candidates`
contact event, four dedicated CV download attempts, all four original EN500M
analytics event checksums unchanged, and nine analytics events in total. These
are local synthetic results, not production or message-delivery verification.
Credentials, adapters, fixture evidence and local tests remain outside the PR.
Contact replay, separate activation, role, membership and privacy-signal cases
are covered by local automated tests; browser-level replay, failure handling and
mobile/tablet checks remain separate manual checks.

Before deployment:

- Integrate a real production privacy preference provider with the existing
  `qnduitPrivacy` contract, including permission validity and withdrawal. Collection
  stays off without permission or an actually documented applicable exception;
  persistent browser measurement needs its own valid basis. Local adapters do not
  establish production permission or complete unique-visitor coverage.
- Use shared atomic rate-limit stores if deploying multiple backend instances;
  the current default stores are per-process memory.
- Perform live authorized Admin CV regression verification, preserving existing
  Admin access. Local Employer tests do not establish this result.
- Configure the target environment's existing analytics secret and accurate
  tracking-start timestamp; provision and verify owner/time and 90-day TTL indexes
  through the approved operational process. Do not regenerate an established secret
  or start date, or include local provisioning scripts in the feature PR.

Cloudinary raw CV direct-URL exposure remains a separate security follow-up for
Medi. QNDUIT route authorization does not revoke public provider URLs or resolve
provider-level CV privacy. No storage migration is included in EN500N.

## ACP shared job links

In Employer → My Jobs, **Copy job link** copies
`<site-origin>/jobs/share/:id` for a published, unexpired employer job.
The ID is the existing 24-character hexadecimal job ID. Changing the job title
or company name leaves the copied link valid.

The resolver waits for auth initialization and the initial account session
check when present. It replaces the shared URL in browser history.

| Visitor | Destination |
| --- | --- |
| Signed-in Talent | `/talent-dashboard/job-results/details/:id` |
| Guest, expired session, Employer or Admin | `/jobs/:id`, then the public page's current title and company slug |

Direct public links (including older slugs) and dashboard links keep their
existing behavior. The details pages still enforce availability through the
existing jobs API. A malformed shared ID shows an unavailable message.

For internal Apply, guests go to sign-in with the job ID and source in router
state. After Talent sign-in, the app validates the ID and source (employer or
admin) and builds the dashboard path locally. On the dashboard, Apply Now opens
the existing form with applicant details, saved CV choices and an optional
cover letter. Only Submit application sends the application. Signed-in Talent can still apply directly on the public page.
External Apply keeps its existing launch and sign-in flow.
