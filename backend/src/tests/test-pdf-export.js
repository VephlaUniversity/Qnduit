import pdfmake from "pdfmake";
import Roboto from "pdfmake/fonts/Roboto.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

pdfmake.addFonts(Roboto);

const robotoFontDirectory = path.resolve(
  path.dirname(
    fileURLToPath(import.meta.resolve("pdfmake/fonts/Roboto.js"))
  ),
  "Roboto"
);

const allowedRobotoFonts = new Set(
  [
    "Roboto-Regular.ttf",
    "Roboto-Medium.ttf",
    "Roboto-Italic.ttf",
    "Roboto-MediumItalic.ttf",
  ].map(name => path.resolve(robotoFontDirectory, name))
);

pdfmake.setUrlAccessPolicy(() => false);

pdfmake.setLocalAccessPolicy(filePath =>
  typeof filePath === "string" &&
  allowedRobotoFonts.has(path.resolve(filePath))
);

const buffer = await pdfmake
  .createPdf({
    content: ["QNDUIT CV Rewrite PDF test"],
  })
  .getBuffer();

console.log("PDF export successful:", buffer.length, "bytes");