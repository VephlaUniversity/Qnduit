import { useAuth } from "../hooks/useAuth";
import { useAiSubscription } from "../hooks/useAiSubscription";
import { IntroCheckout } from "../subscriptions/IntroOffer";
import { createElement, useLayoutEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Upload,
  FileText,
  Pencil,
  Sparkle,
  Check,
  ChevronDown,
  Clock,
  Lock,
  ArrowRight,
} from "lucide-react";
import { Testimonials } from "../home/Testimonials";
import { CTA } from "../home/CTA";
import CvRewriteTrial from "../CvRewriteTrial";

const steps = [
  [Upload, "Upload your CV", "Start with the CV you already have."],
  [
    FileText,
    "Add the job description",
    "Paste the requirements for the role you want.",
  ],
  [
    Pencil,
    "Rewrite, review & download",
    "Generate a tailored draft, edit it, then download your CV.",
  ],
];
const features = [
  ["Rewrite", "Make long or repeated bullets easier to read."],
  ["Enrich", "Bring out the tools and skills you actually used."],
  ["Highlight", "Put your most relevant work and results first."],
  ["Personalize", "Prioritize the experience the job calls for."],
];
const examples = [
  [
    JobPreview,
    "Start with the job",
    "Upload your existing CV and paste the job description so QnduitAI knows what to tailor.",
  ],
  [
    DraftPreview,
    "Get a tailored draft",
    "QnduitAI brings the most relevant experience forward for the role you’re applying to.",
  ],
  [
    ReviewPreview,
    "Make it yours",
    "Review the suggestions, edit the details and download a CV you’re ready to send.",
  ],
];

const navyTexture =
  "bg-[#09111f] bg-[repeating-linear-gradient(135deg,transparent_0_4px,#ffffff09_4px_5px)]";
const previewPanel =
  "rounded-[.65em] border border-[#24334a] bg-[#0a0f17] p-[3%]";

function JobPreview() {
  return (
    <>
      <div
        className={
          previewPanel + " flex items-center justify-between font-medium"
        }
      >
        Alex_Morgan_CV.pdf{" "}
        <span className="text-[.8em] font-bold text-yellow-400">Uploaded</span>
      </div>
      <div className={previewPanel + " mt-[3.5%]"}>
        <p className="text-[.8em] font-bold text-slate-300">JOB DESCRIPTION</p>
        <p className="my-[1%] text-[1.08em] font-semibold">Product Designer</p>
        <p className="text-[.9em] text-slate-300">
          User research and onboarding
        </p>
      </div>
    </>
  );
}

function DraftPreview() {
  return (
    <>
      <div className="relative grid grid-cols-2 gap-[13%]">
        {["Original CV", "Tailored CV"].map((title, i) => (
          <div
            key={title}
            className={
              navyTexture +
              " rounded-[.7em] border px-[7%] py-[10%] " +
              (i ? "border-yellow-400" : "border-[#24334a]")
            }
          >
            <p
              className={
                "text-[.95em] font-bold " +
                (i ? "text-yellow-400" : "text-slate-300")
              }
            >
              {title}
            </p>
            <p className="my-[4%] font-medium">Alex Morgan</p>
            <div
              className={
                "h-[.32em] rounded-full " +
                (i ? "bg-yellow-400" : "bg-[#1b283d]")
              }
            />
            <div className="my-[6%] h-[.23em] rounded-full bg-[#1b283d]" />
            <div className="h-[.23em] rounded-full bg-[#1b283d]" />
          </div>
        ))}
        <ArrowRight
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-yellow-400"
          size="1.65em"
        />
      </div>
      <p className="mt-[3.5%] text-center text-[.95em] font-medium text-yellow-400">
        Tailored for Product Designer
      </p>
    </>
  );
}

function ReviewPreview() {
  return (
    <>
      <div className={previewPanel}>
        <div className="flex items-center justify-between border-b border-[#24334a] pb-[2%] font-semibold">
          Tailored draft{" "}
          <span className="text-[.8em] text-yellow-400">EDIT</span>
        </div>
        <p className="pt-[2%] text-[.9em] text-slate-300">
          Led user research for an onboarding redesign.
        </p>
      </div>
      <div className="mt-[3.5%] flex items-center justify-between text-[.85em] text-slate-300">
        Ready to review{" "}
        <span className="rounded-[.7em] border border-[#24334a] bg-[#0a0f17] px-[3%] py-[1.5%] font-semibold text-yellow-400">
          Download CV
        </span>
      </div>
    </>
  );
}

const benefits = [
  [
    "Showcase",
    "Portfolio tools",
    "Premium themes & layout customisation",
    "Rich project case studies",
    "Custom portfolio addresses & domains",
    "Multiple portfolios tailored to different roles",
  ],
  [
    "Get seen",
    "Visibility tools",
    "Portfolio analytics",
    "Employer enquiries & availability settings",
    "Testimonials & credibility features",
    "Portfolio sharing & discoverability tools",
  ],
  [
    "Apply",
    "Job search tools",
    "Detailed employer profiles",
    "Unlimited job exploration",
    "Job application tracking",
    "Unlimited direct messaging to employers",
  ],
];
const questions = [
  [
    "How many CV rewrites can I try for free?",
    "You get two free rewrites per account, once. After both are used, upgrade to Qnduit Premium to keep rewriting.",
  ],
  [
    "When will I be charged?",
    "If you’re eligible for the introductory offer, you pay $1.00 USD upfront for 48 hours. After that, $5.99 USD is charged automatically each month until you cancel. The standard plan is $5.99 USD per month from checkout.",
  ],
  [
    "How do I manage or cancel my subscription?",
    "Open Subscription in your Qnduit account settings to manage or cancel. Cancel before your next billing date to avoid the next charge.",
  ],
];
const wrap = "mx-auto w-[90%] md:w-[87%] max-w-[1250px]";
const heading =
  "text-[clamp(1.65rem,3.6vw,3.25rem)] font-medium leading-tight tracking-[-.045em]";
const label = "text-xs uppercase tracking-widest text-[#f6c927] mb-3";
const pill =
  "inline-flex items-center justify-center rounded-full min-h-12 px-10 py-3 md:py-4 transition hover:brightness-90";
const gold = "text-[#f6c927]";

function ResumePreview() {
  const caption = "text-[10px] font-bold tracking-widest text-[#435574]";
  return (
    <div className="mx-auto w-full max-w-[428px] text-[13px] lg:mt-2">
      <div className="mx-auto flex min-h-[346px] max-w-[334px] flex-col rounded-2xl bg-[#f2f7ff] p-5 text-[#19243b] sm:p-6 lg:ml-[2%] lg:w-[78%]">
        <div className={caption + " flex justify-between"}>
          <span>CURRICULUM VITAE</span>
          <span>01 / 01</span>
        </div>
        <p className="mt-4 text-3xl font-bold">Alex Morgan</p>
        <p className="border-b border-slate-300 pb-3 text-slate-600">
          Product Designer
        </p>
        <p className={caption + " mt-3.5"}>EXPERIENCE</p>
        <p className="mt-1 font-bold">Product Designer · Studio North</p>
        <p className="mt-3 rounded-lg bg-[#e8eef7] p-2.5 text-slate-800">
          Worked on onboarding and interviewed users to improve the experience.
        </p>
        <p className={caption + " mt-auto pt-7"}>SKILLS</p>
        <p className="mb-3 mt-1 text-xs text-slate-600">
          User research · Onboarding flows.
        </p>
      </div>
      <div className="mt-2.5 rounded-2xl border border-[#364a66] bg-[#1c2b43] px-3 py-3.5 sm:px-4">
        <div className="flex items-center justify-between gap-1 text-[9px] font-bold tracking-widest text-slate-300 sm:text-[10px]">
          <span>QNDUITAI ASSISTANT</span>
          <span className="rounded bg-[#090f17] px-2 py-1 sm:px-6">
            ORIGINAL CV
          </span>
        </div>
        <p className="mt-2 text-[15px] font-medium">
          Tailor my CV for this Product Designer role.
        </p>
      </div>
    </div>
  );
}

// Same inline artwork as the Public Listing badge in TalentPlans.
const premiumBadge = (
  <svg
    aria-hidden="true"
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
  >
    <path
      d="M21.2502 18.4701L19.6002 18.8601C19.2302 18.9501 18.9402 19.2301 18.8602 19.6001L18.5102 21.0701C18.3202 21.8701 17.3002 22.1201 16.7702 21.4901L13.7802 18.0501C13.5402 17.7701 13.6702 17.3301 14.0302 17.2401C15.8002 16.8101 17.3902 15.8201 18.5602 14.4101C18.7502 14.1801 19.0902 14.1501 19.3002 14.3601L21.5202 16.5801C22.2802 17.3401 22.0102 18.2901 21.2502 18.4701Z"
      fill="#B2CFFF"
    />
    <path
      d="M2.69919 18.4701L4.34919 18.8601C4.71919 18.9501 5.00919 19.2301 5.08919 19.6001L5.43919 21.0701C5.62919 21.8701 6.64919 22.1201 7.17919 21.4901L10.1692 18.0501C10.4092 17.7701 10.2792 17.3301 9.91919 17.2401C8.14919 16.8101 6.55919 15.8201 5.38919 14.4101C5.19919 14.1801 4.85919 14.1501 4.64919 14.3601L2.42919 16.5801C1.66919 17.3401 1.93919 18.2901 2.69919 18.4701Z"
      fill="#B2CFFF"
    />
    <path
      d="M12 2C8.13 2 5 5.13 5 9C5 10.45 5.43 11.78 6.17 12.89C7.25 14.49 8.96 15.62 10.95 15.91C11.29 15.97 11.64 16 12 16C12.36 16 12.71 15.97 13.05 15.91C15.04 15.62 16.75 14.49 17.83 12.89C18.57 11.78 19 10.45 19 9C19 5.13 15.87 2 12 2ZM15.06 8.78L14.23 9.61C14.09 9.75 14.01 10.02 14.06 10.22L14.3 11.25C14.49 12.06 14.06 12.38 13.34 11.95L12.34 11.36C12.16 11.25 11.86 11.25 11.68 11.36L10.68 11.95C9.96 12.37 9.53 12.06 9.72 11.25L9.96 10.22C10 10.03 9.93 9.75 9.79 9.61L8.94 8.78C8.45 8.29 8.61 7.8 9.29 7.69L10.36 7.51C10.54 7.48 10.75 7.32 10.83 7.16L11.42 5.98C11.74 5.34 12.26 5.34 12.58 5.98L13.17 7.16C13.25 7.32 13.46 7.48 13.65 7.51L14.72 7.69C15.39 7.8 15.55 8.29 15.06 8.78Z"
      fill="#B2CFFF"
    />
  </svg>
);

const offerTexture =
  "bg-[repeating-linear-gradient(135deg,transparent_0_4px,#ffffff08_4px_5px)]";

function Pricing({ plan }) {
  const { isAuthenticated } = useAuth();
  const { active, terms, monthly, offer, seconds } = plan;
  const intro = !isAuthenticated || Boolean(terms);
  const renewal = monthly ?? "$5.99";
  const countdown =
    seconds > 0
      ? [
          Math.floor(seconds / 86400),
          Math.floor(seconds / 3600) % 24,
          Math.floor(seconds / 60) % 60,
          seconds % 60,
        ]
      : null;
  const lines = intro
    ? [
        `Then ${renewal}/month, charged automatically until cancelled`,
        "Cancel before the 48 hours end to avoid the first monthly charge.",
      ]
    : active
      ? ["View your subscription and billing details in My Plan."]
      : [
          "Monthly Public Listing subscription.",
          "Review your billing details at checkout.",
        ];

  return (
    <section
      id="ai-pricing"
      className="mx-auto max-w-[800px] scroll-mt-24 px-5 py-16"
    >
      <h2 className={heading}>Qnduit Premium pricing</h2>
      <div className="mt-10 grid gap-5 text-left text-[15px] text-slate-300 md:grid-cols-2">
        <div
          className={
            offerTexture +
            " flex flex-col justify-between gap-8 rounded-[36px] border border-white/10 bg-[#262b33] p-5 sm:p-7"
          }
        >
          <p className="text-[11px] font-bold tracking-widest text-[#f6c927]">
            {intro ? "LIMITED-TIME INTRO OFFER" : "QNDUIT PREMIUM"}
          </p>
          <h3 className="max-w-[12ch] text-[32px] font-medium leading-[1.18] tracking-tight text-white">
            {intro ? "Two days of full access" : "Full Premium access"}
          </h3>
          <p>
            {intro
              ? "Try every Premium feature for two days"
              : "Explore Premium features"}
            , from CV Rewrite to portfolios and employer messaging.
          </p>
          {intro ? (
            <div className="mb-2">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-widest text-[#f6c927]">
                <Clock size={16} aria-hidden="true" />
                INTRO OFFER ENDS IN
              </p>
              <div className="grid grid-cols-4 gap-1.5 text-center">
                {["DAYS", "HRS", "MIN", "SEC"].map((unit, i) => (
                  <div
                    key={unit}
                    className="rounded-lg border border-[#354963] bg-[#19273d] py-2"
                  >
                    <strong className="block text-xl leading-6 text-white tabular-nums">
                      {countdown ? String(countdown[i]).padStart(2, "0") : "--"}
                    </strong>
                    <span className="block text-[9px] font-bold tracking-widest">
                      {unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#f6c927]">
              {active
                ? "Your Public Listing is active."
                : plan.expired
                  ? "The intro offer has ended."
                  : "Talent · Public Listing"}
            </p>
          )}
        </div>
        <div className="rounded-[36px] border border-[#578fd8] bg-gradient-to-b from-[#0a1932] via-[#030a16] to-[#030a16]">
          <div
            className={offerTexture + " h-full rounded-[inherit] p-5 sm:p-7"}
          >
            <h3 className="flex items-center gap-2 text-[22px] font-medium leading-tight tracking-tight text-[#b2cfff]">
              {premiumBadge} Qnduit Premium
            </h3>
            <p className="mt-1 text-lg">
              {intro ? "2 days of full access" : "Public Listing"}
            </p>
            <p className="my-5 flex items-baseline gap-2 text-lg">
              {intro || monthly ? (
                <>
                  <strong className="text-[56px] leading-none tracking-tight text-white">
                    {intro ? (terms ? offer.initial("public") : "$1.00") : monthly}
                  </strong>
                  {intro ? "today" : "/month"}
                </>
              ) : (
                <strong className="text-3xl text-white">
                  {active ? "Active" : "Talent plan"}
                </strong>
              )}
            </p>
            <ul className="space-y-4">
              {lines.map((line) => (
                <li key={line} className="flex items-center gap-1">
                  <Check
                    size={14}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                  {line}
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={plan.disabled}
              onClick={plan.subscribe}
              className="mt-5 flex min-h-12 w-full items-center justify-center gap-1 rounded-full border border-[#578fd8] bg-[#09111f] font-medium"
            >
              {plan.button} <ArrowRight size={15} aria-hidden="true" />
            </button>
            <p className="mt-5 flex items-center justify-center gap-1 text-[11px] font-semibold">
              <Lock size={15} aria-hidden="true" />
              Checkout powered by Bachs
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function AI() {
  const plan = useAiSubscription();
  const { offer } = plan;
  const { hash } = useLocation();
  useLayoutEffect(() => {
    if (hash === "#ai-pricing" || hash === "#cv-rewrite") {
      document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "instant" });
    }
  }, [hash]);

  return (
    <main className="bg-[#0e0e10] text-center text-white">
      <section className="bg-[radial-gradient(#ffffff10_1px,transparent_1px),linear-gradient(#19263a,#101010_45%,#0e0e10)] bg-[size:20px_20px,100%_100%] pt-12 md:pt-16">
        <div className={wrap}>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#344b68] bg-[#1d2c43] px-2.5 py-1.5 text-[11px] font-bold leading-[14px] text-[#b8d2f8]">
            <Sparkle size={14} strokeWidth={2.5} aria-hidden="true" />
            QnduitAI / CV Rewrite
          </span>
          <h1 className="mt-9 text-[clamp(2rem,9.5vw,4.9rem)] font-medium leading-[1.06] tracking-[-.055em] md:text-[min(5.5vw,4.9rem)]">
            Your experience.
            <br />
            <span className={gold}>
              Rewritten for the <br className="md:hidden" />
              role.
            </span>
          </h1>
          <p className="mx-auto my-6 max-w-xl text-slate-300 md:text-xl">
            Upload your CV and add a job description. Qnduit creates a tailored
            CV you can review, edit and download.
          </p>
          <div className="flex flex-col justify-center gap-4 md:flex-row">
            <a href="#cv-rewrite" className={pill + " bg-blue-500"}>
              Try CV Rewrite free
            </a>
            <button
              type="button"
              disabled={plan.disabled}
              onClick={plan.subscribe}
              className={pill + " bg-white text-black"}
            >
              {plan.button}
            </button>
          </div>
          <p className="my-7 text-xs text-slate-300">
            Two free rewrites per account. No subscription required to try.
          </p>
          <div
            id="cv-rewrite"
            className="mx-auto mt-12 w-full max-w-5xl scroll-mt-24"
            >
            <CvRewriteTrial />
          </div>
        </div>
      </section>
      <section className={wrap + " pb-16 pt-24 md:pt-36"}>
        <p className={label}>How it works</p>
        <h2 className={heading}>Tailor your CV in three steps</h2>
        <div className="mt-8 grid gap-8 rounded-3xl bg-[#272c32] p-6 text-left md:grid-cols-3 md:p-10">
          {steps.map(([Icon, title, copy], i) => (
            <div
              key={title}
              className="flex gap-4 md:block md:border-white/10 md:pl-5 md:[&:not(:first-child)]:border-l"
            >
              <div
                className={
                  gold +
                  " inline-flex shrink-0 items-center gap-2 self-start text-xl leading-6 md:mb-4"
                }
              >
                0{i + 1}
                {createElement(Icon, {
                  className: "inline text-slate-300",
                  size: 20,
                })}
              </div>
              <div>
                <h3 className="text-lg">{title}</h3>
                <p className="mt-1 text-sm text-gray-300">{copy}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto mb-16 grid w-[92%] max-w-[1320px] items-center gap-y-9 rounded-[28px] border border-[#2b3b54] bg-[#090f16] bg-[repeating-linear-gradient(135deg,transparent_0_6px,#ffffff06_6px_7px,transparent_7px_10px)] px-[4%] py-9 text-left lg:grid-cols-[50%_36%] lg:gap-x-[10%] lg:px-[min(4.6vw,65px)]">
        <div>
          <p className="inline-block rounded-full border border-[#3c506d] bg-[#1c2b43] px-2.5 py-1 text-[10px] font-bold tracking-widest text-[#f6c927]">
            QNDUITAI IN ACTION
          </p>
          <h2 className="mt-4 text-[clamp(1.75rem,6.5vw,3.25rem)] font-medium leading-[1.15] tracking-[-.045em] lg:text-[min(3.65vw,52px)]">
            A clearer CV,{" "}
            <span className={gold}>
              tailored <br className="hidden lg:block" />
              to the role.
            </span>
          </h2>
          <p className="mt-5 text-slate-300 xl:text-[17px]">
            QnduitAI uses your CV and the job description to suggest what to
            rewrite, expand or bring forward without inventing experience.
          </p>
          <div className="my-4 flex items-center gap-2 text-sm font-semibold">
            <span className="text-[10px] tracking-widest text-slate-300">
              EXAMPLE ROLE
            </span>
            Product Designer
          </div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            {features.map(([title, copy], index) => (
              <div
                key={title}
                className="rounded-[14px] border border-[#2b3b54] bg-[#0b1321]/55 p-2.5 sm:min-h-28 sm:p-3.5"
              >
                <h3 className="flex items-center gap-1 text-[13px] font-medium sm:gap-2 sm:text-lg">
                  <span className="rounded border border-[#3c506d] bg-[#1c2b43] px-1 py-0.5 text-[10px] font-bold tracking-wider text-[#f6c927] sm:px-1.5 sm:py-1">
                    0{index + 1}
                  </span>
                  {title}
                </h3>
                <p className="mt-2 text-[13px] text-slate-300 sm:text-[15px]">
                  {copy}
                </p>
              </div>
            ))}
          </div>
        </div>
        <ResumePreview />
      </section>
      <section className="bg-[#0a1018] py-16 md:py-24">
        <div className={wrap}>
          <h2 className={heading}>A CV tailored to the role</h2>
          <p className="mt-3 text-gray-300">
            Show Qnduit the job you want. Get a tailored draft you can edit and
            download.
          </p>
          <div className="my-12 grid gap-5 lg:grid-cols-3">
            {examples.map(([Preview, title, copy]) => (
              <article
                key={title}
                className={
                  navyTexture +
                  " mx-auto w-full min-w-0 max-w-[420px] rounded-[38px] border border-[#2b3d59] [container-type:inline-size]"
                }
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-[7%] aspect-[4/3] w-4/5 rounded-[4.5cqw] border border-[#1b2d48] bg-gradient-to-b from-[#0a1a34] via-[#030b18] to-[#030b18] p-[4%] text-left text-[max(10px,3cqw)] leading-[1.35]"
                >
                  <div className="mb-[3.5%] flex items-center justify-between border-b border-slate-400 pb-[6%]">
                    <span className="flex items-center gap-[.45em] text-[1.16em] font-semibold tracking-widest">
                      <span className="size-[1em] bg-[#5d80ff] [mask:url('/images/header-logo.svg')_center/contain_no-repeat]" />
                      QNDUITAI
                    </span>
                    <span className="flex w-[1.3em] flex-col items-end gap-[.26em]">
                      <span className="h-px w-full bg-white" />
                      <span className="h-px w-full bg-white" />
                      <span className="h-px w-1/2 bg-white" />
                    </span>
                  </div>
                  {createElement(Preview)}
                </div>
                <h3 className="mt-[5%] text-[max(20px,6cqw)] font-medium leading-tight">
                  {title}
                </h3>
                <p className="mx-auto mb-[7%] mt-[2%] w-4/5 text-[max(14px,3.75cqw)] leading-relaxed text-slate-300">
                  {copy}
                </p>
              </article>
            ))}
          </div>
          <p className="border-b border-white/10 pb-5 text-left text-xs uppercase tracking-wider">
            Also included with Qnduit Premium
          </p>
          <div className="mt-6 grid grid-cols-2 gap-5 text-left md:grid-cols-3">
            {benefits.map(([title, subtitle, ...items]) => (
              <div key={title}>
                <h3 className={gold + " text-2xl md:text-4xl"}>{title}</h3>
                <p className="my-3">{subtitle}</p>
                <ul className="space-y-2 text-sm leading-5 text-gray-300">
                  {items.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check
                        aria-hidden="true"
                        size={16}
                        className="mt-0.5 shrink-0 text-[#8bbcff]"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>
      <div className="text-left [&_a]:inline-flex [&_a]:min-h-11 max-lg:[&_.grid]:grid-cols-1">
        <Testimonials />
      </div>
      <Pricing plan={plan} />
      <IntroCheckout
        offer={offer}
        expired={plan.expired}
        onExpired={plan.expire}
      />
      <section className="mx-auto max-w-[704px] px-5 pb-24 pt-8">
        <p className={label}>SUBSCRIPTION HELP</p>
        <h2 className={heading + " mb-8"}>Good to know</h2>
        {questions.map(([question, answer]) => (
          <details
            open
            key={question}
            className={
              offerTexture +
              " group mb-3 rounded-2xl border border-white/15 bg-[#191919] px-5 text-left"
            }
          >
            <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 py-5 text-[15px] font-medium">
              {question}
              <ChevronDown
                size={18}
                className="shrink-0 group-open:rotate-180"
              />
            </summary>
            <p className="pb-5 text-[13px] text-slate-300">{answer}</p>
          </details>
        ))}
        <div className="mt-7 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/20 p-5 text-left text-[15px] font-medium">
          <div>
            Still have a question in mind?
            <p className="mt-1 text-[13px] font-normal text-slate-300">
              Contact us if you have any other questions.
            </p>
          </div>
          <Link
            to="/contact"
            className="inline-flex min-h-11 items-center rounded-full border border-blue-400 bg-gray-200 px-4 text-sm text-slate-900 hover:bg-white"
          >
            Contact us
          </Link>
        </div>
      </section>
      <CTA />
    </main>
  );
}
