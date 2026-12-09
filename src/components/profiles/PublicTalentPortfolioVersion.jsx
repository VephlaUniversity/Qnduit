
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import axios from "axios";

import PublicTalentPortfolioView from "./PublicTalentPortfolioView";
import PublicTalentContent from "./PublicTalentContent";
import PublicTalentPresentation from "./PublicTalentPresentation";
import { NotFound } from "../pages/NotFound";
import { API_BASE_URL } from "../utils/api";

const unavailableDocumentPath = typeof document !== "undefined"
  && document.querySelector('meta[name="qnduit-unlisted-not-found"]')
  ? window.location.pathname
  : null;

export default function PublicTalentPortfolioVersion() {
  const params = useParams();
  if (params.token && unavailableDocumentPath === window.location.pathname) return <NotFound />;
  return <PortfolioVersionContent key={params.token} {...params} />;
}

function PortfolioVersionContent({ username, slug, token }) {
  const versionPath = token
    ? `/unlisted/${encodeURIComponent(token)}`
    : `/public/${encodeURIComponent(username)}/portfolio-versions/${encodeURIComponent(slug)}`;

  const [talent, setTalent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [responseStatus, setResponseStatus] = useState(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const fetchVersion = async () => {
      setLoading(true);
      setResponseStatus(null);
      setLoadError(false);
      setTalent(null);

      try {
        const response = await axios.get(
          `${API_BASE_URL}/api/talents${versionPath}`,
          { signal: controller.signal }
        );

        const result = response.data;

        if (
          result?.success !== true ||
          !result?.talent?.username ||
          !result?.talent?.portfolioVersion ||
          !Array.isArray(result.talent.portfolioVersion.projectKeys) ||
          typeof result.talent.requiresQnduitBranding !== "boolean"
        ) {
          throw new Error("Invalid public portfolio version response.");
        }

        if (!cancelled) setTalent(result.talent);
      } catch (error) {
        if (!cancelled) {
          setLoadError(true);
          setResponseStatus(error.response?.status);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchVersion();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [versionPath]);

  if (loading) {
    return (
      <PublicTalentPresentation>
        <p className="text-gray-400">
          Loading targeted portfolio...
        </p>
      </PublicTalentPresentation>
    );
  }

  if (token && responseStatus === 404) return <NotFound />;

  if (!talent) {
    const message = responseStatus === 404 || responseStatus === 403
      ? "This targeted portfolio is unavailable. It may have been unpublished or moved."
      : loadError
        ? "We couldn't load this portfolio. Please try again."
        : "This targeted portfolio does not exist.";

    return (
      <PublicTalentPresentation centerContent>
        <NotFound
          embedded
          title="Portfolio unavailable"
          message={message}
        />
      </PublicTalentPresentation>
    );
  }

  return token ? <PublicTalentPortfolioView talent={talent} /> : <PublicTalentContent talent={talent} />;
}
