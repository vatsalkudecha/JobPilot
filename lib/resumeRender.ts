import type { ParsedResume } from "@/types/domain";
import fs from "fs";
import path from "path";
import { config } from "@/lib/config";

/**
 * Render a structured resume to plain text, DOCX, and PDF.
 * No facts are added here — this only lays out the parsed data.
 */

export function resumeToText(r: ParsedResume): string {
  const lines: string[] = [];
  const p = r.personal;
  lines.push(p.name || "");
  const contact = [
    p.email,
    p.phone,
    p.location,
    p.linkedin ? `LinkedIn: ${p.linkedin}` : "",
    p.github ? `GitHub: ${p.github}` : "",
    p.portfolio ? `Portfolio: ${p.portfolio}` : "",
  ]
    .filter(Boolean)
    .join("  |  ");
  if (contact) lines.push(contact);
  lines.push("");

  if (r.summary) lines.push("SUMMARY", r.summary, "");

  if (r.experience.length) {
    lines.push("EXPERIENCE");
    for (const e of r.experience) {
      const dates = e.startDate ? ` (${e.startDate}${e.endDate ? ` - ${e.endDate}` : ""})` : "";
      lines.push(`${e.role} - ${e.company}${e.location ? `, ${e.location}` : ""}${dates}`);
      for (const resp of e.responsibilities) lines.push(`- ${resp}`);
      for (const a of e.achievements) lines.push(`- ${a}`);
      lines.push("");
    }
  }

  if (r.projects.length) {
    lines.push("PROJECTS");
    for (const pr of r.projects) {
      lines.push(`${pr.name}${pr.technologies?.length ? ` — ${pr.technologies.join(", ")}` : ""}`);
      if (pr.description) lines.push(`  ${pr.description}`);
      for (const resp of pr.responsibilities || []) lines.push(`- ${resp}`);
      for (const res of pr.results || []) lines.push(`- ${res}`);
      lines.push("");
    }
  }

  if (r.education.length) {
    lines.push("EDUCATION");
    for (const ed of r.education) {
      lines.push(
        `${ed.degree} - ${ed.institution}${ed.dates ? ` (${ed.dates})` : ""}${ed.gpa ? `, GPA: ${ed.gpa}` : ""}`
      );
    }
    lines.push("");
  }

  const skillSections = Object.entries(r.skills).filter(([, v]) => v.length > 0);
  if (skillSections.length) {
    lines.push("SKILLS");
    for (const [cat, list] of skillSections) {
      lines.push(`${label(cat)}: ${list.join(", ")}`);
    }
    lines.push("");
  }

  if (r.certifications.length) {
    lines.push("CERTIFICATIONS");
    for (const c of r.certifications) lines.push(`- ${c}`);
    lines.push("");
  }

  if (r.achievements.length) {
    lines.push("ACHIEVEMENTS");
    for (const a of r.achievements) lines.push(`- ${a}`);
    lines.push("");
  }

  return lines.join("\n");
}

function label(cat: string): string {
  const map: Record<string, string> = {
    programmingLanguages: "Programming Languages",
    frameworks: "Frameworks",
    databases: "Databases",
    cloud: "Cloud",
    devops: "DevOps",
    tools: "Tools",
    softSkills: "Soft Skills",
  };
  return map[cat] ?? cat;
}

/**
 * Write plain-text and DOCX versions and return file paths.
 * (PDF is written separately via lib/pdf.ts.)
 */
export async function writeResumeFiles(
  structured: ParsedResume,
  subdir: string,
  baseName: string
): Promise<{ txtPath: string; docxPath: string }> {
  const dir = path.join(config.dataDir, "resumes", subdir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const txtPath = path.join(dir, `${baseName}.txt`);
  const docxPath = path.join(dir, `${baseName}.docx`);

  fs.writeFileSync(txtPath, resumeToText(structured), "utf-8");

  const buf = await buildDocx(structured);
  fs.writeFileSync(docxPath, buf);

  return { txtPath, docxPath };
}

import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
} from "docx";

async function buildDocx(r: ParsedResume): Promise<Buffer> {
  const children: Paragraph[] = [];
  const p = r.personal;

  children.push(
    new Paragraph({
      children: [new TextRun({ text: p.name || "", bold: true, size: 32 })],
      alignment: AlignmentType.CENTER,
      heading: HeadingLevel.TITLE,
    })
  );

  const contact = [
    p.email,
    p.phone,
    p.location,
    p.linkedin,
    p.github,
    p.portfolio,
  ].filter(Boolean);
  if (contact.length) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: contact.join("  |  "), size: 22 })],
        alignment: AlignmentType.CENTER,
      })
    );
  }

  children.push(new Paragraph({ spacing: { after: 200 } }));

  if (r.summary) {
    children.push(sectionHeading("SUMMARY"));
    children.push(new Paragraph({ children: [new TextRun(r.summary)], spacing: { after: 200 } }));
  }

  if (r.experience.length) {
    children.push(sectionHeading("EXPERIENCE"));
    for (const e of r.experience) {
      const dates = e.startDate ? `  ${e.startDate}${e.endDate ? ` - ${e.endDate}` : ""}` : "";
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${e.role} - ${e.company}`, bold: true, size: 24 })],
          spacing: { before: 120 },
        })
      );
      if (e.location || dates) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: `${e.location ?? ""}${e.location ? ", " : ""}${dates}`.trim(), italics: true, size: 22 })],
          })
        );
      }
      for (const resp of e.responsibilities) children.push(bullet(resp));
      for (const a of e.achievements) children.push(bullet(a));
    }
  }

  if (r.projects.length) {
    children.push(sectionHeading("PROJECTS"));
    for (const pr of r.projects) {
      const tech = pr.technologies?.length ? ` — ${pr.technologies.join(", ")}` : "";
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${pr.name}${tech}`, bold: true, size: 24 })],
          spacing: { before: 120 },
        })
      );
      if (pr.description) children.push(new Paragraph({ children: [new TextRun(pr.description)] }));
      for (const resp of pr.responsibilities || []) children.push(bullet(resp));
      for (const res of pr.results || []) children.push(bullet(res));
    }
  }

  if (r.education.length) {
    children.push(sectionHeading("EDUCATION"));
    for (const ed of r.education) {
      const suffix = [ed.dates, ed.gpa ? `GPA: ${ed.gpa}` : ""].filter(Boolean).join(", ");
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${ed.degree} - ${ed.institution}`, bold: true, size: 24 }),
            ...(suffix ? [new TextRun({ text: ` (${suffix})`, italics: true, size: 22 })] : []),
          ],
          spacing: { before: 80 },
        })
      );
    }
  }

  const skillSections = Object.entries(r.skills).filter(([, v]) => v.length > 0);
  if (skillSections.length) {
    children.push(sectionHeading("SKILLS"));
    for (const [cat, list] of skillSections) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${label(cat)}: `, bold: true }),
            new TextRun(list.join(", ")),
          ],
        })
      );
    }
  }

  if (r.certifications.length) {
    children.push(sectionHeading("CERTIFICATIONS"));
    for (const c of r.certifications) children.push(bullet(c));
  }

  if (r.achievements.length) {
    children.push(sectionHeading("ACHIEVEMENTS"));
    for (const a of r.achievements) children.push(bullet(a));
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function sectionHeading(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, bold: true, size: 26, color: "1F2937" })],
    spacing: { before: 220, after: 60 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 1, color: "AAAAAA" } },
  });
}

function bullet(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, size: 22 })],
    bullet: { level: 0 },
    spacing: { after: 40 },
  });
}
