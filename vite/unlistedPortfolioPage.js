import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export function unlistedPortfolioPage(apiBaseUrl) {
  const localApi = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(apiBaseUrl)
    ? apiBaseUrl.replace(/\/$/, "")
    : null;

  return {
    name: "unlisted-portfolio-page",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split("?", 1)[0] ?? "";
        if (!/^\/portfolio-share\/view(?:\/|$)/i.test(path)) return next();

        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("X-Robots-Tag", "noindex");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        const reply = (status, html) => {
          res.statusCode = status;
          res.end(req.method === "HEAD" ? undefined : html);
        };
        const match = /^\/portfolio-share\/view\/([A-Za-z0-9_-]{43})\/?$/i.exec(path);
        if (!["GET", "HEAD"].includes(req.method)) return reply(404, "");

        try {
          let status = 404;
          if (match) {
            if (!localApi) throw new Error("No local portfolio API configured.");
            const decision = await fetch(`${localApi}/api/talents/unlisted/${match[1]}`, {
              method: "HEAD", redirect: "error", signal: AbortSignal.timeout(5000),
            });
            if (decision.ok) status = 200;
            else if (decision.status !== 404) throw new Error("Portfolio API unavailable.");
          }

          if (req.method === "HEAD") return reply(status, "");
          let shell = await readFile(resolve(server.config.root, "index.html"), "utf8");
          if (status === 404) {
            shell = shell.replace("</head>", '  <meta name="qnduit-unlisted-not-found" />\n  </head>');
          }
          return reply(status, await server.transformIndexHtml(path, shell));
        } catch {
          return reply(503, "<!doctype html><title>Portfolio unavailable</title><h1>Portfolio temporarily unavailable</h1>");
        }
      });
    },
  };
}
