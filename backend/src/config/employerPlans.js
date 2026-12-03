import process from "node:process";

export const EMPLOYER_PLANS = {
  bronze: {
    amount: 6.99,
    currency: "USD",
    paymentPlanId: Number(
      process.env.FLW_EMPLOYER_BRONZE_PLAN_ID
    ),
    bachsProductId: process.env.BACHS_EMPLOYER_BRONZE_PRODUCT_ID?.trim() || null,
  },

  silver: {
    amount: 8.99,
    currency: "USD",
    paymentPlanId: Number(
      process.env.FLW_EMPLOYER_SILVER_PLAN_ID
    ),
    bachsProductId: process.env.BACHS_EMPLOYER_SILVER_PRODUCT_ID?.trim() || null,
  },

  platinum: {
    amount: 12.99,
    currency: "USD",
    paymentPlanId: Number(
      process.env.FLW_EMPLOYER_PLATINUM_PLAN_ID
    ),
    bachsProductId: process.env.BACHS_EMPLOYER_PLATINUM_PRODUCT_ID?.trim() || null,
  },
};
