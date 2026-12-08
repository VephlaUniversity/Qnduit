import { defineConfig, loadEnv } from "vite";
import { localPortfolioHtml } from "./vite/portfolioHtml.js";
import { unlistedPortfolioPage } from "./vite/unlistedPortfolioPage.js";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import process from "node:process";
import { fileURLToPath } from "node:url";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const { VITE_API_BASE_URL } = loadEnv(mode, process.cwd());
  return {
    plugins: [tailwindcss(), react(), localPortfolioHtml(VITE_API_BASE_URL), unlistedPortfolioPage(VITE_API_BASE_URL)],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
  };
});
