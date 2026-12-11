import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import { Lock } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";
import { friendlyError } from "../utils/userMessage";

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

function OfferForSession({ actor, feature, token }) {
  const headingId = useId();
  const [offer, setOffer] = useState(null);
  const [left, setLeft] = useState(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState("");
  const viewed = useRef(false);
  const posting = useRef(false);
  const version = useRef(0);
  const headers = { Authorization: `Bearer ${token}` };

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

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function pay() {
    if (posting.current || offer?.expired || left === 0) return;
    posting.current = true;
    const id = ++version.current;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const { data } = await axios.post(`${endpoint}/events`, { feature, action: "click" }, { headers, timeout: 10000 });
      if (id !== version.current) return;
      receive(data);
      window.dispatchEvent(new CustomEvent(offerChanged, { detail: actor }));
      if (data.status === "active") setNotice("The subscription offer will be available shortly.");
    } catch (err) {
      if (id === version.current && !axios.isCancel(err)) {
        setError(friendlyError(err, "Unable to start the offer. Please try again."));
      }
    } finally {
      posting.current = false;
      if (id === version.current) setWorking(false);
    }
  }

  const expired = offer?.expired || left === 0;
  return (
    <section aria-labelledby={headingId} className="@container my-4 w-full max-w-2xl rounded-xl border border-blue-500/25 bg-[#1A1A1E] text-white">
      <div className="flex flex-col gap-4 p-5 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:justify-between @min-[34rem]:gap-6 @min-[34rem]:p-6">
        <div className="min-w-0">
          <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
            <Lock aria-hidden="true" className="size-4 shrink-0 text-blue-400" />
            {featureHeadings[feature] ?? "Unlock premium access"}
          </h2>
          <p className="mt-2 text-sm leading-6 text-gray-300">Pay $1.00 today to begin. 2 days full access, then $5.99/month.</p>
          {expired ? <p role="status" className="mt-1 text-sm text-gray-300">This offer has ended.</p>
            : left !== null && <p className="mt-1 text-sm tabular-nums text-blue-200" role="timer">Offer ends in {formatRemaining(left)}</p>}
          {notice && <p role="alert" className="mt-1 text-sm text-blue-100">{notice}</p>}
          {error && <p role="alert" className="mt-1 text-sm text-red-200">{error}</p>}
        </div>
        <button type="button" onClick={pay} disabled={working || expired}
          className="min-h-11 w-full shrink-0 whitespace-nowrap rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-60 @min-[34rem]:w-auto">
          {working ? "Please wait…" : "Pay $1.00"}
        </button>
      </div>
    </section>
  );
}

export default function PremiumOfferPrompt({ feature }) {
  const { user } = useAuth();
  if (!user) return null;
  const actor = `${user.userType}:${user.id || user._id}`;
  const token = browserSessions().find(session => session.actor === actor)?.token;
  return token ? <OfferForSession key={`${actor}:${feature}:${token}`} actor={actor} feature={feature} token={token} /> : null;
}
