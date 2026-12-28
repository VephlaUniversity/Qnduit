import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useAuth } from "./useAuth";
import { API_BASE_URL } from "../utils/api";
import { browserSessions } from "../utils/requestSafety";
import { createEmployerPlanRequestSession } from "../utils/employerPlanRequest";

export function useEmployerPlanRequest() {
  const { user } = useAuth();
  const actor = user?.userType === "employer" ? `employer:${user.id || user._id}` : "";
  const owner = browserSessions().find(row => row.actor === actor), ownerKey = owner ? `${actor}:${owner.token}` : "";
  const session = useMemo(() => createEmployerPlanRequestSession({ client: axios, baseUrl: API_BASE_URL,
    readOwner: () => browserSessions().find(row => `${row.actor}:${row.token}` === ownerKey),
  }), [ownerKey]);
  const [result, setResult] = useState({ status: "loading" });
  const submission = useRef(null);
  const update = useCallback(value => setResult({ ...value, ownerKey }), [ownerKey]);
  useEffect(() => () => session.cancel(), [session]);
  const refresh = useCallback(() => session.load(update), [session, update]);
  const waitForSubmission = useCallback(() => submission.current, []);
  async function submit(action) {
    if (submission.current) return;
    const pending = action();
    submission.current = pending;
    try { return await pending; }
    finally { submission.current = null; }
  }
  return { refresh, waitForSubmission,
    result: result.ownerKey === ownerKey ? result : { status: "loading" },
    upgrade: (toPlan, recover) => submit(() => session.upgrade(toPlan, update, url => window.location.assign(url), recover)),
    send: (toPlan, saved) => submit(() => session.send(toPlan, update, saved)),
  };
}
