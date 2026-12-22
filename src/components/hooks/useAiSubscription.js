import { aiPlanSearch } from "../utils/aiPlan";
import axios from "axios";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "./useAuth";
import { useTalentSubscription } from "./useTalentSubscription";
import { useIntroOffer } from "./useIntroOffer";
import { useCheckoutDiscount, formatCheckoutUsd } from "./useCheckoutDiscount";
import { hasTalentPublicAccess } from "../utils/talentEntitlements";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";

const endpoint = API_BASE_URL + "/api/premium-offer";
const standard = "/payment?plan=public&userType=talent";
const myPlan = "/talent-dashboard/my-plan";

function deadline(data) {
  if (data.status === "expired") return 0;
  if (data.status === "not_started") return null;
  const ms = Date.parse(data.expiresAt) - Date.parse(data.serverNow);
  if (data.status !== "active" || !Number.isFinite(ms))
    throw Error("Invalid offer expiry");
  return performance.now() + ms;
}

function secondsLeft(end) {
  return end == null
    ? null
    : Math.max(0, Math.ceil((end - performance.now()) / 1000));
}

export function useAiSubscription() {
  const navigate = useNavigate();
  const { user, isLoading } = useAuth();
  const talent = user?.userType === "talent";
  const subscription = useTalentSubscription(talent);
  const active = hasTalentPublicAccess(subscription);
  const [revision, setRevision] = useState(0);
  const offer = useIntroOffer("talent", talent && { revision });
  const { token } = offer;
  const { price } = useCheckoutDiscount({
    role: "talent",
    plan: "public",
    enabled: talent && !active,
  });
  const [clock, setClock] = useState(null);
  const [trigger, setTrigger] = useState(null);
  const [seconds, setSeconds] = useState(null);
  const request = useRef(null);
  const readVersion = useRef(0);
  const end = clock?.token === token ? clock?.end : null;
  const expired = end === 0 || (end != null && seconds === 0);
  const terms = !active && !expired ? offer.options.public : null;

  useEffect(() => {
    if (active && offer.selected) offer.close();
  }, [active, offer]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const headers = { Authorization: `Bearer ${token}` };
    const read = () => {
      if (request.current) return;
      const version = ++readVersion.current;
      axios
        .get(endpoint, {
          headers,
          signal: controller.signal,
          timeout: 10000,
          qnduitBoundedRead: true,
        })
        .then(({ data }) => {
          if (controller.signal.aborted || version !== readVersion.current)
            return;
          const end = deadline(data);
          setClock({ token, end });
          setSeconds(secondsLeft(end));
        })
        .catch(() => {
          /* A click always confirms the expiry with the server. */
        });
    };
    read();
    window.addEventListener("focus", read);
    window.addEventListener("pageshow", read);
    return () => {
      controller.abort();
      request.current?.abort();
      request.current = null;
      window.removeEventListener("focus", read);
      window.removeEventListener("pageshow", read);
    };
  }, [token]);

  useEffect(() => {
    if (!end || expired) return;
    const timer = setInterval(() => setSeconds(secondsLeft(end)), 1000);
    return () => clearInterval(timer);
  }, [end, expired]);

  const loading =
    isLoading ||
    (talent && (subscription.loading || (!active && offer.loading)));
  const error =
    talent && !active && (subscription.error || offer.error || !token);
  const pending = trigger?.token === token && !!trigger;
  function subscribe(event) {
    if (pending || loading) return;
    if (!user) return navigate("/signin" + aiPlanSearch);
    if (!talent || !token)
      return toast.error(
        "Sign in with a Talent account to choose Public Listing.",
      );
    if (active) return navigate(myPlan);
    // Confirm both reads again, including after returning from another tab.
    setTrigger({ token, button: event.currentTarget });
    subscription.refresh();
    setRevision((value) => value + 1);
  }

  useEffect(() => {
    if (!pending || loading || request.current) return;
    if (error) {
      setTrigger(null);
      toast.error("Unable to check your plan. Please try again.");
      return;
    }
    if (active || !terms || secondsLeft(end) === 0) {
      setTrigger(null);
      navigate(active ? myPlan : standard);
      return;
    }
    const controller = new AbortController();
    readVersion.current++;
    request.current = controller;
    axios
      .post(
        endpoint + "/events",
        { feature: "cv_rewrite", action: "click" },
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          timeout: 10000,
        },
      )
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const owner = browserSessions().find(
          (session) => session.token === token,
        );
        if (!owner) return;
        const end = deadline(data);
        if (end == null) throw Error("Missing offer expiry");
        setClock({ token, end });
        setSeconds(secondsLeft(end));
        window.dispatchEvent(
          new CustomEvent("qnduit:premium-offer-changed", {
            detail: owner.actor,
          }),
        );
        if (!secondsLeft(end)) navigate(standard);
        else offer.open("public", trigger.button);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          toast.error("Unable to confirm the offer. Please try again.");
      })
      .finally(() => {
        if (request.current === controller) {
          request.current = null;
          setTrigger(null);
        }
      });
  }, [
    pending,
    loading,
    error,
    active,
    terms,
    end,
    token,
    offer,
    trigger,
    navigate,
  ]);

  return {
    offer,
    active,
    terms,
    expired,
    subscribe,
    disabled: loading || pending,
    button: active
      ? "View My Plan"
      : pending
        ? "Checking plan…"
        : error
          ? "Retry plan check"
          : "Subscribe Now",
    seconds: terms && end ? seconds : null,
    monthly: active
      ? null
      : terms
        ? offer.monthly("public")
        : price.status === "ready"
          ? formatCheckoutUsd(price.amount)
          : null,
    expire: () => {
      readVersion.current++;
      setClock({ token, end: 0 });
    },
    visitor: !talent,
  };
}
