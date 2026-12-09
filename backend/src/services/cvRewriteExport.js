
import pdfmake from "pdfmake";
import Roboto from "pdfmake/fonts/Roboto.js";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
} from "docx";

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

const MAX_EXPORT_BYTES = 5 * 1024 * 1024;

const exportError = (code, message, statusCode = 422) =>
  Object.assign(new Error(message), { code, statusCode });

function safeText(value, maxLength = 5000) {
  if (typeof value !== "string") return "";

  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function validateArray(value, maxItems, label) {
  if (!Array.isArray(value)) {
    throw exportError(
      "INVALID_CV_CONTENT",
      `Invalid ${label} section.`
    );
  }

  if (value.length > maxItems) {
    throw exportError(
      "CV_EXPORT_LIMIT",
      `The ${label} section contains too many entries.`
    );
  }

  return value;
}

function prepareContent(content) {
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    throw exportError(
      "INVALID_CV_CONTENT",
      "The saved CV content is invalid."
    );
  }

  const contact = content.contact || {};

  const experience = validateArray(
    content.experience || [],
    40,
    "experience"
  ).map(item => ({
    title: safeText(item.title, 200),
    company: safeText(item.company, 200),
    location: safeText(item.location, 200),
    startDate: safeText(item.startDate, 50),
    endDate: safeText(item.endDate, 50),
    description: safeText(item.description, 5000),
    achievements: validateArray(
      item.achievements || [],
      15,
      "experience achievements"
    ).map(value => safeText(value, 2000)).filter(Boolean),
  }));

  const education = validateArray(
    content.education || [],
    30,
    "education"
  ).map(item => ({
    institution: safeText(item.institution, 200),
    qualification: safeText(item.qualification, 200),
    fieldOfStudy: safeText(item.fieldOfStudy, 200),
    location: safeText(item.location, 200),
    startDate: safeText(item.startDate, 50),
    endDate: safeText(item.endDate, 50),
    details: safeText(item.details, 3000),
  }));

  const projects = validateArray(
    content.projects || [],
    30,
    "projects"
  ).map(item => ({
    name: safeText(item.name, 200),
    role: safeText(item.role, 200),
    dates: safeText(item.dates, 100),
    description: safeText(item.description, 3000),
    technologies: validateArray(
      item.technologies || [],
      30,
      "project technologies"
    ).map(value => safeText(value, 120)).filter(Boolean),
    achievements: validateArray(
      item.achievements || [],
      15,
      "project achievements"
    ).map(value => safeText(value, 2000)).filter(Boolean),
  }));

  const certifications = validateArray(
    content.certifications || [],
    30,
    "certifications"
  ).map(item => ({
    name: safeText(item.name, 200),
    issuer: safeText(item.issuer, 200),
    date: safeText(item.date, 100),
    credentialId: safeText(item.credentialId, 200),
    credentialUrl: safeText(item.credentialUrl, 500),
  }));

  const languages = validateArray(
    content.languages || [],
    30,
    "languages"
  ).map(item => ({
    name: safeText(item.name, 100),
    proficiency: safeText(item.proficiency, 100),
  }));

  const additionalSections = validateArray(
    content.additionalSections || [],
    20,
    "additional sections"
  ).map(item => ({
    heading: safeText(item.heading, 200),
    items: validateArray(
      item.items || [],
      30,
      "additional section items"
    ).map(value => safeText(value, 3000)).filter(Boolean),
  }));

  return {
    contact: {
      fullName: safeText(contact.fullName, 200),
      professionalTitle: safeText(contact.professionalTitle, 200),
      email: safeText(contact.email, 254),
      phone: safeText(contact.phone, 50),
      location: safeText(contact.location, 200),
      linkedin: safeText(contact.linkedin, 500),
      website: safeText(contact.website, 500),
    },

    professionalSummary: safeText(
      content.professionalSummary,
      5000
    ),

    skills: validateArray(
      content.skills || [],
      100,
      "skills"
    ).map(value => safeText(value, 120)).filter(Boolean),

    experience,
    education,
    projects,
    certifications,
    languages,
    additionalSections,
  };
}

function metadataLine(parts) {
  return parts.filter(Boolean).join(" | ");
}

function addPdfSection(content, heading) {
  content.push({
    text: heading.toUpperCase(),
    style: "sectionHeader",
  });
}

function addPdfEntry(content, title, metadata, description) {
  if (title) {
    content.push({
      text: title,
      style: "entryTitle",
      margin: [0, 5, 0, 2],
    });
  }

  if (metadata) {
    content.push({
      text: metadata,
      style: "muted",
      margin: [0, 0, 0, 3],
    });
  }

  if (description) {
    content.push({
      text: description,
      style: "body",
    });
  }
}

function createPdfDefinition(cv) {
  const output = [];
  const contact = cv.contact;

  if (contact.fullName) {
    output.push({
      text: contact.fullName,
      style: "name",
    });
  }

  if (contact.professionalTitle) {
    output.push({
      text: contact.professionalTitle,
      style: "subtitle",
    });
  }

  const contactDetails = [
    contact.email,
    contact.phone,
    contact.location,
    contact.linkedin,
    contact.website,
  ];

  if (contactDetails.some(Boolean)) {
    output.push({
      text: contactDetails.filter(Boolean).join(" | "),
      style: "contact",
    });
  }

  if (cv.professionalSummary) {
    addPdfSection(output, "Professional Summary");
    output.push({
      text: cv.professionalSummary,
      style: "body",
    });
  }

  if (cv.skills.length) {
    addPdfSection(output, "Skills");
    output.push({
      ul: cv.skills,
      style: "body",
      margin: [0, 2, 0, 5],
    });
  }

  if (cv.experience.length) {
    addPdfSection(output, "Professional Experience");

    for (const item of cv.experience) {
      addPdfEntry(
        output,
        item.title,
        metadataLine([
          item.company,
          item.location,
          metadataLine([item.startDate, item.endDate]),
        ]),
        item.description
      );

      if (item.achievements.length) {
        output.push({
          ul: item.achievements,
          style: "body",
          margin: [0, 2, 0, 5],
        });
      }
    }
  }

  if (cv.education.length) {
    addPdfSection(output, "Education");

    for (const item of cv.education) {
      addPdfEntry(
        output,
        item.qualification || item.fieldOfStudy,
        metadataLine([
          item.institution,
          item.location,
          metadataLine([item.startDate, item.endDate]),
        ]),
        item.details
      );
    }
  }

  if (cv.projects.length) {
    addPdfSection(output, "Projects");

    for (const item of cv.projects) {
      addPdfEntry(
        output,
        item.name,
        metadataLine([item.role, item.dates]),
        item.description
      );

      if (item.technologies.length) {
        output.push({
          text: `Technologies: ${item.technologies.join(", ")}`,
          style: "muted",
        });
      }

      if (item.achievements.length) {
        output.push({
          ul: item.achievements,
          style: "body",
        });
      }
    }
  }

  if (cv.certifications.length) {
    addPdfSection(output, "Certifications");

    for (const item of cv.certifications) {
      addPdfEntry(
        output,
        item.name,
        metadataLine([item.issuer, item.date]),
        metadataLine([
          item.credentialId,
          item.credentialUrl,
        ])
      );
    }
  }

  if (cv.languages.length) {
    addPdfSection(output, "Languages");

    output.push({
      ul: cv.languages.map(item =>
        metadataLine([item.name, item.proficiency])
      ).filter(Boolean),
      style: "body",
    });
  }

  for (const section of cv.additionalSections) {
    if (!section.heading || !section.items.length) continue;

    addPdfSection(output, section.heading);

    output.push({
      ul: section.items,
      style: "body",
    });
  }

  return {
    pageSize: "A4",
    pageMargins: [44, 48, 44, 48],

    info: {
      title: contact.fullName
        ? `${contact.fullName} - CV`
        : "Professional CV",
      author: "QNDUIT",
      subject: "Tailored Curriculum Vitae",
    },

    defaultStyle: {
      font: "Roboto",
      fontSize: 9,
      lineHeight: 1.2,
      color: "#252525",
    },

    styles: {
      name: {
        fontSize: 23,
        bold: true,
        color: "#17243A",
        margin: [0, 0, 0, 3],
      },
      subtitle: {
        fontSize: 11,
        color: "#344767",
        margin: [0, 0, 0, 5],
      },
      contact: {
        fontSize: 8,
        color: "#555555",
        margin: [0, 0, 0, 10],
      },
      sectionHeader: {
        fontSize: 10,
        bold: true,
        characterSpacing: 0.5,
        color: "#17243A",
        margin: [0, 12, 0, 5],
      },
      entryTitle: {
        fontSize: 9.5,
        bold: true,
      },
      muted: {
        fontSize: 8.5,
        color: "#555555",
        margin: [0, 0, 0, 3],
      },
      body: {
        fontSize: 9,
        lineHeight: 1.2,
      },
    },

    content: output,

    footer: (currentPage, pageCount) => ({
      text: `${currentPage} / ${pageCount}`,
      alignment: "center",
      fontSize: 8,
      color: "#888888",
      margin: [0, 18, 0, 0],
    }),
  };
}

function docxParagraph(
  text,
  { bold = false, size = 20, before = 0, after = 100 } = {}
) {
  return new Paragraph({
    children: [
      new TextRun({
        text,
        bold,
        size,
        font: "Arial",
      }),
    ],
    spacing: {
      before,
      after,
    },
  });
}

function docxHeading(children, heading) {
  if (!children.length) return;

  children.push(
    docxParagraph(heading.toUpperCase(), {
      bold: true,
      size: 21,
      before: 260,
      after: 100,
    })
  );
}

function docxBullet(children, value) {
  if (!value) return;

  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `• ${value}`,
          size: 20,
          font: "Arial",
        }),
      ],
      indent: { left: 240 },
      spacing: { after: 60 },
    })
  );
}

function createDocxDocument(cv) {
  const children = [];
  const contact = cv.contact;

  if (contact.fullName) {
    children.push(
      docxParagraph(contact.fullName, {
        bold: true,
        size: 32,
        after: 60,
      })
    );
  }

  if (contact.professionalTitle) {
    children.push(
      docxParagraph(contact.professionalTitle, {
        size: 23,
        after: 100,
      })
    );
  }

  const contactDetails = [
    contact.email,
    contact.phone,
    contact.location,
    contact.linkedin,
    contact.website,
  ];

  const contactLine = contactDetails.filter(Boolean).join(" | ");

  if (contactLine) {
    children.push(
      docxParagraph(contactLine, {
        size: 17,
        after: 220,
      })
    );
  }

  if (cv.professionalSummary) {
    docxHeading(children, "Professional Summary");
    children.push(docxParagraph(cv.professionalSummary));
  }

  if (cv.skills.length) {
    docxHeading(children, "Skills");
    cv.skills.forEach(value => docxBullet(children, value));
  }

  if (cv.experience.length) {
    docxHeading(children, "Professional Experience");

    for (const item of cv.experience) {
      if (item.title) {
        children.push(
          docxParagraph(item.title, {
            bold: true,
            after: 40,
          })
        );
      }

      const metadata = metadataLine([
        item.company,
        item.location,
        metadataLine([item.startDate, item.endDate]),
      ]);

      if (metadata) {
        children.push(
          docxParagraph(metadata, {
            size: 18,
            after: 60,
          })
        );
      }

      if (item.description) {
        children.push(docxParagraph(item.description));
      }

      item.achievements.forEach(value =>
        docxBullet(children, value)
      );
    }
  }

  if (cv.education.length) {
    docxHeading(children, "Education");

    for (const item of cv.education) {
      const title = item.qualification || item.fieldOfStudy;

      if (title) {
        children.push(
          docxParagraph(title, {
            bold: true,
            after: 40,
          })
        );
      }

      const metadata = metadataLine([
        item.institution,
        item.location,
        metadataLine([item.startDate, item.endDate]),
      ]);

      if (metadata) {
        children.push(docxParagraph(metadata, { size: 18 }));
      }

      if (item.details) {
        children.push(docxParagraph(item.details));
      }
    }
  }

  if (cv.projects.length) {
    docxHeading(children, "Projects");

    for (const item of cv.projects) {
      if (item.name) {
        children.push(
          docxParagraph(item.name, {
            bold: true,
            after: 40,
          })
        );
      }

      const metadata = metadataLine([item.role, item.dates]);

      if (metadata) {
        children.push(docxParagraph(metadata, { size: 18 }));
      }

      if (item.description) {
        children.push(docxParagraph(item.description));
      }

      if (item.technologies.length) {
        children.push(
          docxParagraph(
            `Technologies: ${item.technologies.join(", ")}`,
            { size: 18 }
          )
        );
      }

      item.achievements.forEach(value =>
        docxBullet(children, value)
      );
    }
  }

  if (cv.certifications.length) {
    docxHeading(children, "Certifications");

    for (const item of cv.certifications) {
      if (item.name) {
        children.push(
          docxParagraph(item.name, {
            bold: true,
            after: 40,
          })
        );
      }

      const metadata = metadataLine([
        item.issuer,
        item.date,
        item.credentialId,
        item.credentialUrl,
      ]);

      if (metadata) children.push(docxParagraph(metadata));
    }
  }

  if (cv.languages.length) {
    docxHeading(children, "Languages");

    cv.languages.forEach(item => {
      const value = metadataLine([
        item.name,
        item.proficiency,
      ]);

      docxBullet(children, value);
    });
  }

  for (const section of cv.additionalSections) {
    if (!section.heading || !section.items.length) continue;

    docxHeading(children, section.heading);

    section.items.forEach(value =>
      docxBullet(children, value)
    );
  }

  return new Document({
    creator: "QNDUIT",
    title: contact.fullName
      ? `${contact.fullName} - CV`
      : "Professional CV",
    description: "Tailored Curriculum Vitae",

    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 850,
              right: 900,
              bottom: 850,
              left: 900,
            },
          },
        },
        children,
      },
    ],
  });
}

export async function renderCvExport(content, format) {
  const cv = prepareContent(content);

  try {
    let buffer;
    let mimeType;
    let extension;

    if (format === "pdf") {
      const definition = createPdfDefinition(cv);

      buffer = await pdfmake
        .createPdf(definition)
        .getBuffer();

      mimeType = "application/pdf";
      extension = "pdf";
    } else if (format === "docx") {
      const document = createDocxDocument(cv);

      buffer = await Packer.toBuffer(document);

      mimeType =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

      extension = "docx";
    } else {
      throw exportError(
        "UNSUPPORTED_EXPORT_FORMAT",
        "Choose PDF or DOCX."
      );
    }

    if (
      !Buffer.isBuffer(buffer) ||
      !buffer.length ||
      buffer.length > MAX_EXPORT_BYTES
    ) {
      throw exportError(
        "EXPORT_SIZE_LIMIT",
        "The generated CV exceeds the export size limit."
      );
    }

    return {
      buffer,
      mimeType,
      extension,
    };
  } catch (error) {
        if (error.code && error.statusCode) throw error;

        throw Object.assign(
            new Error(
            "Unable to generate the CV file. Please try again.",
            { cause: error }
            ),
            {
            code: "CV_EXPORT_FAILED",
            statusCode: 500,
            }
        );
    }
}
