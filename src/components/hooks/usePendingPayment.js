import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";

const endpoint = `${API_BASE_URL}/api/payments/pending-payment`;
export function usePendingPayment(owner, onSettled) {
  const token = owner?.token;
  const actor = owner?.actor;
  const [result, setResult] = useState(null);
  const [busyToken, setBusyToken] = useState(null);
  const active = useRef(null);
  const read = useRef(null);
  const belongs = useCallback(() => browserSessions().some(session => session.token === token && session.actor === actor), [actor, token]);
  const probe = useCallback(() => {
    if (!token) return;
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    axios.get(endpoint, { headers: { Authorization: `Bearer ${token}` }, signal: request.signal, timeout: 10000, qnduitBoundedRead: true })
      .then(({ data }) => {
        if (!request.signal.aborted && belongs()) setResult(previous => !data.unresolved && previous?.token === token && previous.status === "closed" ? previous : { token, ...data });
      }).catch(() => {});
    return () => request.abort();
  }, [belongs, token]);
  useEffect(() => probe(), [probe]);
  const state = result?.token === token ? result : null;

  async function refresh(resumeAfterCheck = false, { identityOnly = false } = {}) {
    if (!token || active.current === token || !belongs()) return;
    active.current = token;
    read.current?.abort();
    setBusyToken(token);
    try {
      const { data } = await axios.post(`${endpoint}/refresh`, { identityOnly }, { headers: { Authorization: `Bearer ${token}` }, timeout: 60000 });
      if (!belongs() || identityOnly) return;
      setResult({ token, ...data });
      if (resumeAfterCheck === true && data.resumeRef === state.resumeRef && data.status === "open" && data.checkoutUrl) window.location.assign(data.checkoutUrl);
      if (["none", "closed", "successful", "duplicate"].includes(data.status)) onSettled?.(data);
    } catch {
      if (belongs() && !identityOnly) setResult({ token, status: "unavailable", unresolved: true });
    } finally {
      if (active.current === token) {
        active.current = null;
        setBusyToken(null);
      }
    }
  }
  async function restart() {
    if (!state?.retryRef || state.intro || !belongs() || active.current === token) return;
    active.current = token;
    setBusyToken(token);
    try {
      const path = actor.startsWith("employer:") ? "employer/create-checkout" : "create-checkout";
      const { data } = await axios.post(API_BASE_URL + "/api/payments/" + path,
        { plan: state.plan, expectedMinor: state.replacementMinor, retryRef: state.retryRef }, { headers: { Authorization: "Bearer " + token }, timeout: 60000 });
      if (belongs() && data.checkoutUrl) window.location.assign(data.checkoutUrl);
    } catch {
      if (belongs()) setResult({ token, unresolved: true, status: "unavailable" });
    } finally {
      if (active.current === token) {
        active.current = null;
        setBusyToken(null);
      }
    }
  }
  function resume() {
    if (state?.canResume) return refresh(true);
    if (state?.status === "open" && state.checkoutUrl && belongs()) window.location.assign(state.checkoutUrl);
  }
  return { state, refresh, restart, resume, probe, busy: busyToken === token,
    markUnresolved: () => { setResult({ token, unresolved: true }); probe(); } };
}
