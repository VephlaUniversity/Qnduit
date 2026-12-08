import { useRef, useState } from "react";
import axios from "axios";
import { API_BASE_URL } from "../../utils/api";
import { friendlyError } from "../../utils/userMessage";
import { Button } from "../../ui/button";

const actionStyle = "min-h-11 bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-blue-300";

export default function PortfolioUnlistedLink({ versionId, options, currentOwner }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(false);
  const endpoint = `${API_BASE_URL}/api/talents/portfolio-versions/${versionId}/unlisted-link`;

  async function change(revoke = false) {
    if (request.current || !currentOwner()) return;
    request.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (revoke) {
        await axios.delete(endpoint, options);
        if (currentOwner()) {
          setUrl("");
          setMessage("Unlisted link revoked.");
        }
      } else {
        const { data } = await axios.post(endpoint, {}, options);
        if (data?.success !== true || !/^\/portfolio-share\/view\/[A-Za-z0-9_-]{43}$/.test(data.path ?? "")) {
          throw new Error("Invalid unlisted link response.");
        }
        if (currentOwner()) setUrl(new URL(data.path, window.location.origin).href);
      }
    } catch (error) {
      if (currentOwner()) setMessage(friendlyError(error, "Couldn’t confirm the unlisted link change. Try again."));
    } finally {
      request.current = false;
      if (currentOwner()) setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Unlisted link copied.");
    } catch {
      setMessage("Copy the link from the field below.");
    }
  }

  return <fieldset disabled={busy} className="space-y-3 border-t border-white/10 pt-3">
    <legend className="font-medium text-white">Unlisted link</legend>
    <p className="text-sm text-gray-400">Anyone with the link can open this version while your portfolio is visible and Public Listing is active. Generating a link replaces the previous one. Copy it before leaving this page.</p>
    {url && <input aria-label="Unlisted portfolio URL" readOnly value={url}
      className="w-full rounded-md border border-white/20 bg-[#0F1419] px-3 py-2 text-sm text-white" />}
    <div className="flex flex-wrap gap-2">
      <Button type="button" className={actionStyle} onClick={() => change()}>Generate unlisted link</Button>
      {url && <Button type="button" className={actionStyle} onClick={copy}>Copy unlisted link</Button>}
      <Button type="button" variant="outline" className="min-h-11 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
        onClick={() => change(true)}>Revoke unlisted link</Button>
    </div>
    {message && <p role="status" className="text-sm text-gray-300">{message}</p>}
  </fieldset>;
}
