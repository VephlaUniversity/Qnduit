import { useIntroOffer } from "../hooks/useIntroOffer";
import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import { Lock } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { API_BASE_URL } from "../utils/api";
import { employerPlanName } from "../utils/employerSubscription";
import { browserSessions } from "../utils/requestSafety";
import { friendlyError } from "../utils/userMessage";
import { IntroCheckout } from "./IntroOffer";

const endpoint = `${API_BASE_URL}/api/premium-offer`;
const offerChanged = "qnduit:premium-offer-changed";

const featureHeadings = {
  application_tracking: "Unlock application tracking",
  cv_rewrite: "Unlock CV rewriting",
  extra_projects: "Unlock more portfolio projects",
  jobs: "Unlock more job postings",
  messaging: "Unlock messaging",
  portfolio_themes: "Unlock portfolio themes",
  profile_views: "Unlock profile view history",
};

function remainingAt(offer, now) {
  return Math.max(0, Math.ceil((offer.remainingMs - (now - offer.receivedAt)) / 1000));
}

function formatRemaining(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
}

function OfferForSession({ actor, feature, role, token }) {
  const headingId = useId();
  const navigate = useNavigate();
  const [offer, setOffer] = useState(null);
  const [left, setLeft] = useState(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [renewalPlan, setRenewalPlan] = useState("");
  const viewed = useRef(false);
  const posting = useRef(false);
  const version = useRef(0);
  const headers = { Authorization: `Bearer ${token}` };
  const intro = useIntroOffer(role, { expectedActor: actor });
  const employer = role === "employer";
  const plan = employer ? renewalPlan : "public";
  const plans = Object.keys(intro.options);
  const offerPlan = intro.options[plan] ? plan : plans[0];
  const terms = intro.options[offerPlan];
  const expired = offer?.expired || left === 0;
  const standard = expired || (!intro.loading && !terms);
  const standardPath = employer ? "/dashboard/packages" : "/payment?plan=public&userType=talent";

  function receive(data) {
    const remainingMs = Date.parse(data.expiresAt) - Date.parse(data.serverNow);
    const active = data.status === "active" && Number.isFinite(remainingMs);
    setOffer({ active, expired: data.status === "expired", remainingMs, receivedAt: performance.now() });
    setLeft(active ? Math.max(0, Math.ceil(remainingMs / 1000)) : null);
  }

  useEffect(() => {
    let request;
    const auth = { Authorization: `Bearer ${token}` };
    function invalidateRead() {
      request?.abort();
      return ++version.current;
    }
    function refresh() {
      if (posting.current) return;
      const id = invalidateRead();
      request = new AbortController();
      axios.get(endpoint, { headers: auth, signal: request.signal, qnduitBoundedRead: true, timeout: 10000 })
        .then(({ data }) => { if (id === version.current) { receive(data); setError(""); } })
        .catch(err => {
          if (id === version.current && !axios.isCancel(err)) {
            setError(friendlyError(err, "Unable to check the offer. Please try again."));
          }
        });
    }
    function refreshForAccount(event) {
      if (event.detail === actor) refresh();
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    if (!viewed.current) {
      viewed.current = true;
      axios.post(`${endpoint}/events`, { feature, action: "view" }, { headers: auth, timeout: 10000 }).catch(() => {});
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener(offerChanged, refreshForAccount);
    return () => {
      invalidateRead();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener(offerChanged, refreshForAccount);
    };
  }, [actor, feature, token]);

  useEffect(() => {
    if (!offer?.active) return;
    const timer = setInterval(() => {
      const remaining = remainingAt(offer, performance.now());
      setLeft(remaining);
      if (!remaining) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [offer]);

  function expire() {
    setOffer(current => current && { ...current, active: false, expired: true });
    setLeft(0);
    window.dispatchEvent(new CustomEvent(offerChanged, { detail: actor }));
  }

  async function pay(button) {
    if (standard || (offer?.active && remainingAt(offer, performance.now()) === 0)) {
      navigate(standardPath);
      return;
    }
    if (posting.current || !offer || !intro.options[plan]) return;
    posting.current = true;
    const id = ++version.current;
    setWorking(true);
    setError("");
    try {
      const { data } = await axios.post(`${endpoint}/events`, { feature, action: "click" }, { headers, timeout: 10000 });
      if (id !== version.current) return;
      receive(data);
      window.dispatchEvent(new CustomEvent(offerChanged, { detail: actor }));
      if (data.status === "active") intro.open(plan, button);
    } catch (err) {
      if (id === version.current && !axios.isCancel(err)) {
        setError(friendlyError(err, "Unable to start the offer. Please try again."));
      }
    } finally {
      posting.current = false;
      if (id === version.current) setWorking(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className="@container my-4 w-full max-w-2xl rounded-xl border border-blue-500/25 bg-[#1A1A1E] text-white">
      <div className="flex flex-col gap-4 p-5 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:justify-between @min-[34rem]:gap-6 @min-[34rem]:p-6">
        <div className="min-w-0">
          <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
            <Lock aria-hidden="true" className="size-4 shrink-0 text-blue-400" />
            {featureHeadings[feature] ?? "Unlock premium access"}
          </h2>
          {expired ? <p role="status" className="mt-1 text-sm text-gray-300">This offer has ended.</p>
            : terms && <>
              <p className="mt-2 text-sm leading-6 text-gray-300">
                {employer ? intro.options[renewalPlan]?.summary ?? `Get ${terms.introHours / 24} days of Platinum access for ${intro.initial(offerPlan)}, then continue on your selected plan.`
                  : terms.summary ?? `${intro.initial(offerPlan)} for ${terms.introHours / 24} days of Public Listing, then ${intro.monthly(offerPlan)}/month unless you cancel.`}
              </p>
              {left !== null && <p className="mt-1 text-sm tabular-nums text-blue-200" role="timer">Offer ends in {formatRemaining(left)}</p>}
              {employer && <label className="mt-3 block text-sm text-gray-300">
                Monthly plan after the intro
                <select value={renewalPlan} onChange={event => setRenewalPlan(event.target.value)} disabled={working}
                  className="mt-1 block w-full rounded-md border border-white/20 bg-[#1A1A1E] p-2 text-sm text-white">
                  <option value="">Choose a plan</option>
                  {plans.map(option => <option key={option} value={option}>{employerPlanName(option)} · {intro.monthly(option)}/month</option>)}
                </select>
              </label>}
            </>}
          {error && <p role="alert" className="mt-1 text-sm text-red-200">{error}</p>}
        </div>
        <button type="button" onClick={event => pay(event.currentTarget)}
          disabled={working || (!standard && (!offer || !intro.options[plan]))}
          className="min-h-11 w-full shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-60 @min-[34rem]:w-auto">
          {working ? "Please wait…" : standard ? (employer ? "View standard plans" : "Continue to standard checkout")
            : intro.loading ? "Checking offer…" : "Review intro offer"}
        </button>
      </div>
      <IntroCheckout offer={intro} expired={expired} onExpired={expire} />
    </section>
  );
}

export default function PremiumOfferPrompt({ feature }) {
  const { user } = useAuth();
  if (!user) return null;
  const actor = `${user.userType}:${user.id || user._id}`;
  const token = browserSessions().find(session => session.actor === actor)?.token;
  return token ? <OfferForSession key={`${actor}:${feature}:${token}`} actor={actor} feature={feature} role={user.userType} token={token} /> : null;
}
