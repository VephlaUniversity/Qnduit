import { useEffect } from "react";
import { useLocation } from "react-router-dom";

export const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  const aiAnchor = pathname === "/AI" && Boolean(hash);

  useEffect(() => {
    if (aiAnchor) return;
    window.scrollTo(0, 0);
  }, [pathname, aiAnchor]);
  return null;
};
