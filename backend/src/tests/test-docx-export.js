import {
  Document,
  Packer,
  Paragraph,
} from "docx";

const document = new Document({
  sections: [
    {
      children: [
        new Paragraph("QNDUIT CV Rewrite DOCX test"),
      ],
    },
  ],
});

const buffer = await Packer.toBuffer(document);

console.log("DOCX export successful:", buffer.length, "bytes");