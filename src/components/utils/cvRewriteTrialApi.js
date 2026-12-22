import FingerprintJS from "@fingerprintjs/fingerprintjs";

const configuredApi = import.meta.env.VITE_API_URL?.trim();
const apiRoot = (configuredApi || "").replace(/\/+$/, "");

const apiBase = apiRoot
  ? apiRoot.endsWith("/api")
    ? apiRoot
    : `${apiRoot}/api`
  : "/api";

export const CV_TRIAL_API = `${apiBase}/cv-rewrite/trial`;

const TURNSTILE_SITE_KEY =
  import.meta.env.VITE_CV_TRIAL_TURNSTILE_SITE_KEY?.trim();

const REWRITE_IDS_STORAGE_KEY = "qnd_cv_trial_rewrite_ids";

const TURNSTILE_SCRIPT_SELECTOR =
  'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]';

let fingerprintPromise = null;
let turnstileScriptPromise = null;
let sessionBootstrapPromise = null;
let sessionRefreshPromise = null;
let csrfToken = null;
let challengeInProgress = false;

function getFingerprint() {
  if (!fingerprintPromise) {
    fingerprintPromise = FingerprintJS.load({
      monitoring: false,
    }).catch(error => {
      fingerprintPromise = null;
      throw error;
    });
  }

  return fingerprintPromise;
}

async function getDeviceFingerprint() {
  const agent = await getFingerprint();
  const result = await agent.get();

  if (
    typeof result.visitorId !== "string" ||
    result.visitorId.length < 16
  ) {
    throw new Error("Unable to establish your trial identity.");
  }

  return result.visitorId;
}

function loadTurnstile() {
  if (
    window.turnstile &&
    typeof window.turnstile.render === "function"
  ) {
    return Promise.resolve(window.turnstile);
  }

  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(
      TURNSTILE_SCRIPT_SELECTOR
    );

    const script = existing || document.createElement("script");
    let settled = false;

    const finish = error => {
      if (settled) return;

      settled = true;

      window.clearTimeout(timeout);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);

      if (error) {
        reject(error);
        return;
      }

      if (
        window.turnstile &&
        typeof window.turnstile.render === "function"
      ) {
        resolve(window.turnstile);
        return;
      }

      reject(
        new Error("Cloudflare Turnstile failed to initialize.")
      );
    };

    const onLoad = () => finish(null);

    const onError = () => {
      finish(
        new Error("Cloudflare Turnstile could not be loaded.")
      );
    };

    const timeout = window.setTimeout(() => {
      finish(
        new Error("Cloudflare Turnstile loading timed out.")
      );
    }, 15000);

    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });

    if (!existing) {
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

      script.async = true;
      script.dataset.cvTrialTurnstile = "true";

      document.head.appendChild(script);
    } else if (window.turnstile) {
      onLoad();
    }
  }).catch(error => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
}

export async function getCvTrialTurnstileToken(
  action,
  container,
  onError = () => {}
) {
  if (!TURNSTILE_SITE_KEY) {
    throw new Error("Trial security verification is not configured.");
  }

  if (
    !["cv_trial_session", "cv_trial_generate"].includes(action)
  ) {
    throw new Error("Invalid security verification action.");
  }

  if (!(container instanceof HTMLElement)) {
    throw new Error("Security verification area is unavailable.");
  }

  if (challengeInProgress) {
    throw new Error(
      "A security verification is already running."
    );
  }

  challengeInProgress = true;
  container.replaceChildren();

  let widgetId;
  let timeoutId;

  try {
    const turnstile = await loadTurnstile();

    const token = await new Promise((resolve, reject) => {
      let settled = false;

      const finish = (error, value) => {
        if (settled) return;

        settled = true;
        window.clearTimeout(timeoutId);

        if (error) {
          reject(error);
        } else {
          resolve(value);
        }
      };

      timeoutId = window.setTimeout(() => {
        finish(
          new Error(
            "Security verification timed out. Please try again."
          )
        );
      }, 90000);

      try {
        widgetId = turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme: "light",
          size: "normal",

          // Run the challenge directly inside the modal widget.
          execution: "render",
          appearance: "always",

          retry: "auto",

          callback: value => {
            if (typeof value !== "string" || !value) {
              finish(
                new Error("Invalid security verification response.")
              );
              return;
            }

            onError("");
            finish(null, value);
          },

          "error-callback": errorCode => {
            console.warn(
              "Turnstile verification encountered an error:",
              errorCode
            );

            onError(
              "Security verification encountered a temporary problem. Retrying automatically."
            );

            return false;
          },

          "expired-callback": () => {
            finish(
              new Error(
                "Security verification expired. Please try again."
              )
            );
          },

          "timeout-callback": () => {
            finish(
              new Error(
                "Security verification timed out. Please try again."
              )
            );
          },
        });

        // No turnstile.execute() call is needed.
        // Execution is handled by execution: "render".
      } catch (error) {
        finish(
          new Error(
            error.message ||
            "Unable to start security verification."
          )
        );
      }
    });

    return token;
  } finally {
    window.clearTimeout(timeoutId);

    if (widgetId !== undefined) {
      try {
        window.turnstile?.remove(widgetId);
      } catch {
        // Ignore widget cleanup errors.
      }
    }

    container.replaceChildren();
    challengeInProgress = false;
  }
}

export async function cvTrialRequest(path, options = {}) {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//")
  ) {
    throw new Error("Invalid trial API endpoint.");
  }

  const headers = new Headers(options.headers || {});

  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  let response;

  try {
    response = await fetch(`${CV_TRIAL_API}${path}`, {
      ...options,
      headers,
      credentials: "include",
      cache: "no-store",
    });
  } catch (error) {
    error.responseReceived = false;
    throw error;
  }

  let data = null;

  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const error = new Error(
      data?.message ||
      "The trial request could not be completed."
    );

    error.status = response.status;
    error.code = data?.code;
    error.data = data;
    error.responseReceived = true;

    throw error;
  }

  return {
    data,
    status: response.status,
  };
}

export function ensureCvRewriteTrialSession(
  container,
  onError
) {
  if (sessionBootstrapPromise) {
    return sessionBootstrapPromise;
  }

  sessionBootstrapPromise = (async () => {
    const fingerprint = await getDeviceFingerprint();

    const turnstileToken = await getCvTrialTurnstileToken(
      "cv_trial_session",
      container,
      onError
    );

    const { data } = await cvTrialRequest("/session", {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "X-Turnstile-Token": turnstileToken,
      },

      body: JSON.stringify({ fingerprint }),
    });

    if (
      !data?.success ||
      typeof data.csrfToken !== "string" ||
      !data.trial
    ) {
      throw new Error(
        "Unable to establish your anonymous trial session."
      );
    }

    csrfToken = data.csrfToken;

    return data;
  })().catch(error => {
    sessionBootstrapPromise = null;
    csrfToken = null;
    throw error;
  });

  return sessionBootstrapPromise;
}

export function refreshCvRewriteTrialSession(
  container,
  onError
) {
  if (sessionRefreshPromise) {
    return sessionRefreshPromise;
  }

  sessionBootstrapPromise = null;
  csrfToken = null;

  sessionRefreshPromise = ensureCvRewriteTrialSession(
    container,
    onError
  ).finally(() => {
    sessionRefreshPromise = null;
  });

  return sessionRefreshPromise;
}

export function getCvTrialCsrfToken() {
  if (!csrfToken) {
    throw new Error(
      "Your trial session needs to be restored."
    );
  }

  return csrfToken;
}

export function resetCvRewriteTrialSession() {
  sessionBootstrapPromise = null;
  sessionRefreshPromise = null;
  csrfToken = null;
}

export async function refreshCvRewriteTrialStatus() {
  const { data } = await cvTrialRequest("/status");

  if (!data?.success || !data?.trial) {
    throw new Error(
      "Unable to retrieve your trial allowance."
    );
  }

  return data.trial;
}

export function readSavedCvTrialRewriteIds() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(REWRITE_IDS_STORAGE_KEY) || "[]"
    );

    if (!Array.isArray(saved)) {
      return [];
    }

    return [
      ...new Set(
        saved.filter(id =>
          typeof id === "string" &&
          /^[a-f\d]{24}$/i.test(id)
        )
      ),
    ].slice(0, 2);
  } catch {
    return [];
  }
}

export function saveCvTrialRewriteIds(ids) {
  if (!Array.isArray(ids)) return;

  const validIds = [
    ...new Set(
      ids.filter(id =>
        typeof id === "string" &&
        /^[a-f\d]{24}$/i.test(id)
      )
    ),
  ].slice(0, 2);

  try {
    localStorage.setItem(
      REWRITE_IDS_STORAGE_KEY,
      JSON.stringify(validIds)
    );
  } catch {
    // Server-side ownership remains authoritative.
  }
}