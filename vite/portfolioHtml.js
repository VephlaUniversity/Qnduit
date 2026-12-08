const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = value => value.replace(/[&<>"']/g, character => entities[character]);

export function renderPortfolioMetadata(html, { title, description, imageUrl, noindex }) {
  if (title) {
    const escaped = escapeHtml(title);
    html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escaped}</title>`)
      .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/i,
        (_, start, end) => start + escaped + end);
  }
  if (description) {
    const escaped = escapeHtml(description);
    html = html.replace(/(<meta\s+(?:name="description"|property="og:description")\s+content=")[^"]*(")/gi,
      (_, start, end) => start + escaped + end);
  }
  if (imageUrl) {
    html = html.replace(/<\/head>/i, () => `  <meta property="og:image" content="${escapeHtml(imageUrl)}" />\n  </head>`);
  }
  if (noindex === true) {
    html = html.replace(/<\/head>/i, () => '  <meta name="robots" content="noindex" />\n  </head>');
  }
  return html;
}

export function localPortfolioHtml(apiBaseUrl) {
  // Only the development server fetches metadata, and only from the configured loopback API.
  const localApi = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(apiBaseUrl)
    ? apiBaseUrl.replace(/\/$/, "")
    : null;

  return {
    name: "local-portfolio-html",
    apply: "serve",
    async transformIndexHtml(html, context) {
      if (!localApi || !context.originalUrl) return html;
      const path = context.originalUrl.split("?", 1)[0];
      const match = /^\/([^/]+)\/?$/.exec(path);
      if (!match) return html;

      try {
        const username = decodeURIComponent(match[1]);
        if (username.length > 160 || !/^[^./?#\\\s][^/?#\\\s]*$/.test(username)) return html;
        const result = await fetch(`${localApi}/api/talents/public/${encodeURIComponent(username)}/metadata`, {
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!result.ok) return html;
        const metadata = await result.json();
        if (metadata.imageUrl?.startsWith("/")) {
          metadata.imageUrl = new URL(metadata.imageUrl, context.server.resolvedUrls.local[0]).href;
        }
        return renderPortfolioMetadata(html, metadata);
      } catch {
        return html;
      }
    },
  };
}
