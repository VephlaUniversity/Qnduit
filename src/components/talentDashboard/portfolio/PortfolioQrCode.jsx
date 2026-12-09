import { useState } from "react";
import { Button } from "../../ui/button";

const qrButtonClass = "min-h-11 bg-blue-600 text-white hover:bg-blue-700 focus-visible:border-blue-300 focus-visible:ring-blue-300";

export default function PortfolioQrCode({ url }) {
  const [image, setImage] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState(false);

  async function generate() {
    setGenerating(true);
    setError(false);
    try {
      const { default: QRCode } = await import("qrcode");
      setImage(await QRCode.toDataURL(url, { width: 512, margin: 4 }));
    } catch {
      setError(true);
    } finally {
      setGenerating(false);
    }
  }

  return <div className="mt-4">
    {!image && <Button type="button" disabled={generating} onClick={generate}
      className={qrButtonClass}>
      {generating ? "Generating QR code…" : "Generate QR code"}
    </Button>}
    {error && <p role="alert" className="mt-2 text-sm text-red-300">Couldn’t generate the QR code. Try again.</p>}
    {image && <div className="space-y-3">
      <img src={image} alt="QR code for your public portfolio" width={256} height={256}
        className="block h-auto max-w-full rounded-lg bg-white" />
      <Button asChild className={qrButtonClass}>
        <a href={image} download="portfolio-qr.png">Download PNG</a>
      </Button>
    </div>}
  </div>;
}
