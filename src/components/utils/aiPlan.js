export const aiPricing = "/AI?plan=public#ai-pricing";
export const aiPlanSearch = "?plan=public&returnTo=/AI";

// Only the AI Public Listing flow may bypass the normal signup plan picker.
// Never navigate to a destination supplied by the query string.
export function isAiPlan(location) {
  const params = new URLSearchParams(location.search);
  return (
    (params.get("plan") === "public" && params.get("returnTo") === "/AI") ||
    location.state?.aiPlan === "public"
  );
}
