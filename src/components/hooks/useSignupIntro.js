import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "./useAuth";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";

const progressKey = role => `qnduit:${role}:signup-plan`;
const planPages = { talent: "/talent-dashboard/my-plan", employer: "/dashboard/packages" };

export function useIntroOwner(role) {
  const { user } = useAuth();
  const actor = user?.userType === role ? `${role}:${user.id || user._id}` : null;
  const token = browserSessions().find(owner => owner.actor === actor)?.token;
  return useMemo(() => token ? { actor, token } : null, [actor, token]);
}

export function savedSignupOwner(role) {
  const actor = sessionStorage.getItem(progressKey(role));
  return browserSessions().find(owner => actor?.startsWith(`${role}:`) && owner.actor === actor) || null;
}

export function saveSignupPlan(role, owner) {
  if (owner) sessionStorage.setItem(progressKey(role), owner.actor);
}

export function clearSignupPlan(role) {
  sessionStorage.removeItem(progressKey(role));
}

const dashboardNotices = {
  pending: "Verification is pending. You can keep this page open while we check it.",
  cancelled: "Checkout was cancelled.",
  declined: "Checkout was declined.",
  reconciliation: "We’re reviewing your checkout.",
  inactive: "This checkout no longer grants introductory access.",
};

export function useSignupIntro(role, owner, planStep, { signup = true, refresh } = {}) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const ref = search.get("intro"), cancelled = search.get("cancelled") === "1";
  const [result, setResult] = useState(null);
  const state = result?.ref === ref ? result.state : null;
  useEffect(() => {
    if (!ref || !owner || !planStep) return;
    const controller = new AbortController();
    let timer;
    const check = async () => {
      if (!browserSessions().some(session => session.actor === owner.actor && session.token === owner.token)) return;
      try {
        const response = await fetch(`${API_BASE_URL}/api/payments/intro-checkout/status?ref=${encodeURIComponent(ref)}`, {
          headers: { Authorization: `Bearer ${owner.token}` }, signal: controller.signal,
        });
        if (response.status === 404) {
          setResult({ ref, state: "inactive" });
          return;
        }
        if (!response.ok) throw Error("Payment status unavailable");
        const { state: status } = await response.json();
        if (controller.signal.aborted) return;
        if (status === "active") {
          if (signup) clearSignupPlan(role);
          else refresh?.();
          navigate(planPages[role], { replace: true });
          return;
        }
        const next = status === "ready" ? (cancelled ? "cancelled" : "pending") : status;
        setResult({ ref, state: next });
        if (next === "pending") timer = setTimeout(check, 5000);
      } catch {
        if (!controller.signal.aborted) {
          setResult({ ref, state: "pending" });
          timer = setTimeout(check, 5000);
        }
      }
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [ref, cancelled, navigate, owner, planStep, role, signup, refresh]);

  const current = ref ? state || (cancelled ? "cancelled" : "pending") : null;
  const notice = dashboardNotices[current];
  const freeAction = role === "employer" ? "Choose Subscribe Later on any monthly plan card." : "You can continue on Free.";
  return {
    notice: signup && notice && current !== "pending" ? `${notice} Your profile is saved. ${freeAction}` : notice,
    blocked: current === "pending" || current === "reconciliation",
  };
}
