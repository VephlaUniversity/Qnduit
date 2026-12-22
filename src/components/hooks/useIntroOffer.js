import { useState, useEffect, useRef } from "react";
import { useIntroOwner } from "./useSignupIntro";
import { API_BASE_URL } from "../utils/api";

const offerUrl = API_BASE_URL + "/api/payments/intro-offer";
export const money = (minor, currency, minimumFractionDigits = 2) =>
  new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits,
  }).format(minor / 100);
export const initialPrice = (terms) =>
  money(terms.initialMinor, terms.currency, terms.role === "employer" ? 2 : 0);

export function useIntroOffer(role, settings) {
  const owner = useIntroOwner(role);
  const allowed =
    settings &&
    owner &&
    (!settings.expectedActor || owner.actor === settings.expectedActor);
  const token = allowed ? owner.token : null;
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const trigger = useRef(null);
  const revision = settings?.revision;
  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 15000);
    let current = true;
    fetch(offerUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: request.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!current) return;
        if (typeof data?.available !== "boolean")
          throw Error("Offer check failed");
        const terms =
          role === "talent" ? [data.terms] : (data.renewalOptions ?? []);
        const options = data.available
          ? Object.fromEntries(
              terms
                .filter((term) => term?.authorization && term.role === role)
                .map((term) => [term.renewalPlan, term]),
            )
          : {};
        setResult({
          token,
          revision,
          options,
          error: data.available && !Object.keys(options).length,
        });
      })
      .catch(() => {
        if (current) setResult({ token, revision, options: {}, error: true });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      current = false;
      clearTimeout(timeout);
      request.abort();
    };
  }, [token, role, revision]);

  const ready =
    token && token === result?.token && revision === result.revision;
  const options = token && token === result?.token ? result.options : {};
  return {
    options,
    role,
    token,
    blocked: settings?.blocked,
    signup: settings?.signup,
    error: Boolean(ready && result.error),
    loading: Boolean(token && !ready),
    selected: selection?.token === token ? options[selection.plan] : null,
    open: (plan, button) => {
      trigger.current = button;
      setSelection({ token, plan });
    },
    restoreFocus: () => trigger.current?.focus(),
    close: () => setSelection(null),
    initial: (plan) => initialPrice(options[plan]),
    monthly: (plan) => {
      const term = options[plan];
      return money(term.renewalMinor, term.currency);
    },
  };
}
