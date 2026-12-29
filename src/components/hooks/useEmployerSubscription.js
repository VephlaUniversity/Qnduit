import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useAuth } from "./useAuth";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";
import { createEmployerSubscriptionSession } from "../utils/employerSubscription";
import { friendlyError } from "../utils/userMessage";

export function useEmployerPlanSession(expectedOwner) {
  const { user } = useAuth();
  const actor = user?.userType === "employer" ? `employer:${user.id || user._id}` : null;
  const token = browserSessions().find(owner => owner.actor === actor)?.token;
  const allowed = expectedOwner === undefined || expectedOwner?.actor === actor && expectedOwner?.token === token;
  const session = useMemo(() => createEmployerSubscriptionSession({ client: axios, baseUrl: API_BASE_URL,
    readOwner: () => allowed ? browserSessions().find(owner => owner.actor === actor && owner.token === token) : null,
  }), [actor, token, allowed]);
  useEffect(() => () => session.cancel(), [session]);
  return { session, ownerKey: allowed && actor && token ? `${actor}:${token}` : null };
}

export function useEmployerSubscription(readPlanRequests, waitForSubmission) {
  const { session, ownerKey } = useEmployerPlanSession();
  const readRef = useRef(null);
  const [result, setResult] = useState({ ownerKey: null, loading: true });
  const refresh = useCallback(() => readRef.current?.(), []);
  const refreshAfterChange = useCallback(() => readRef.current?.(true), []);
  useEffect(() => {
    let current = true, reading = false, lastRead = 0;
    let fetching = false, changedDuringRead = false;
    const read = async (afterChange = false) => {
      if (reading) {
        if (afterChange && fetching) changedDuringRead = true;
        return;
      }
      if (!ownerKey) { setResult({ ownerKey, loading: false, error: "Please sign in with an Employer account to view your plan." }); return; }
      reading = true; lastRead = Date.now();
      setResult(previous => ({ ...(previous.ownerKey === ownerKey ? previous : {}), ownerKey, loading: true, error: "" }));
      try {
        const pending = waitForSubmission();
        if (pending) await pending;
        if (!current) return;
        const readBoth = async () => {
          const [subscription, requests] = await Promise.allSettled([session.request("GET"), readPlanRequests()]);
          if (subscription.status === "rejected") throw subscription.reason;
          return { data: subscription.value, options: requests.value };
        };
        fetching = true;
        let { data, options } = await readBoth();
        if (current && (changedDuringRead || (options && options.currentPlan !== data.subscriptionStatus.effectivePlan))) {
          changedDuringRead = false;
          ({ data } = await readBoth());
        }
        if (current) setResult({ ownerKey, data, loading: false, error: "" });
      } catch (error) {
        if (current && !axios.isCancel(error)) setResult(previous => ({ ...previous, loading: false, error: friendlyError(error, "We couldn't load your plan. Please try again.") }));
      } finally {
        fetching = false;
        reading = false;
        if (current && changedDuringRead) {
          changedDuringRead = false;
          void read();
        }
      }
    };
    const wake = () => { if (document.visibilityState !== "hidden" && navigator.onLine !== false && Date.now() - lastRead >= 5000) read(); };
    readRef.current = read;
    read();
    window.addEventListener("focus", wake); window.addEventListener("online", wake); document.addEventListener("visibilitychange", wake);
    return () => { current = false; readRef.current = null; session.cancel(); window.removeEventListener("focus", wake); window.removeEventListener("online", wake); document.removeEventListener("visibilitychange", wake); };
  }, [session, ownerKey, readPlanRequests, waitForSubmission]);
  return { ...(result.ownerKey === ownerKey ? result : { loading: true }), refresh, refreshAfterChange };
}
