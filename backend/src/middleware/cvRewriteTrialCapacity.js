
let active = 0;

const MAX_ACTIVE_TRIAL_GENERATIONS = 1;

export function cvRewriteTrialCapacity(_req, res, next) {
  if (active >= MAX_ACTIVE_TRIAL_GENERATIONS) {
    return res
      .status(429)
      .set("Retry-After", "5")
      .json({
        success: false,
        code: "CV_TRIAL_CAPACITY_REACHED",
        message:
          "CV Rewrite is processing another request. Please try again shortly.",
      });
  }

  active++;

  let released = false;

  const release = () => {
    if (released) return;

    released = true;
    active = Math.max(0, active - 1);

    res.removeListener("finish", release);
    res.removeListener("close", release);
  };

  res.once("finish", release);
  res.once("close", release);

  next();
}
