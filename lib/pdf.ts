import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { ParsedResume } from "@/types/domain";

/**
 * Generate a clean, professional single-page-friendly PDF resume from a
 * structured ParsedResume. Only lays out existing data — no facts added.
 */
export async function generateResumePdf(r: ParsedResume): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]); // Letter
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const margin = 54;
  const width = 612 - margin * 2;
  let y = 792 - margin;

  const dark = rgb(0.12, 0.14, 0.18);
  const gray = rgb(0.35, 0.35, 0.38);
  const line = rgb(0.7, 0.7, 0.72);

  const p = r.personal;

  function drawText(text: string, opts: { font?: typeof font; size?: number; color?: typeof dark; indent?: number } = {}) {
    const f = opts.font ?? font;
    const size = opts.size ?? 11;
    const indent = opts.indent ?? 0;
    const maxW = width - indent;
    const words = text.split(" ");
    let lineText = "";
    const draw = (lt: string) => {
      page.drawText(lt, { x: margin + indent, y, size, font: f, color: opts.color ?? dark });
      y -= size + 3;
    };
    for (const w of words) {
      const test = lineText ? `${lineText} ${w}` : w;
      if (f.widthOfTextAtSize(test, size) > maxW) {
        draw(lineText);
        lineText = w;
      } else {
        lineText = test;
      }
    }
    if (lineText) draw(lineText);
  }

  function ensureSpace(needed: number) {
    if (y < margin + needed) {
      // Continue on a new page.
      const np = pdf.addPage([612, 792]);
      y = 792 - margin;
      return np;
    }
  }

  // Header
  if (p.name) {
    drawText(p.name, { font: bold, size: 20 });
  }
  const contact = [p.email, p.phone, p.location, p.linkedin, p.github, p.portfolio].filter(Boolean);
  if (contact.length) {
    drawText(contact.join("  |  "), { size: 9, color: gray });
  }
  y -= 8;
  page.drawLine({ start: { x: margin, y }, end: { x: margin + width, y }, thickness: 1, color: line });
  y -= 12;

  function section(title: string) {
    ensureSpace(20);
    drawText(title.toUpperCase(), { font: bold, size: 12 });
    page.drawLine({ start: { x: margin, y: y - 2 }, end: { x: margin + width, y: y - 2 }, thickness: 0.7, color: line });
    y -= 8;
  }

  function bulletPoint(text: string) {
    ensureSpace(14);
    drawText(`• ${text}`, { indent: 6 });
  }

  if (r.summary) {
    section("Summary");
    drawText(r.summary, { size: 10 });
    y -= 6;
  }

  if (r.experience.length) {
    section("Experience");
    for (const e of r.experience) {
      ensureSpace(16);
      const dates = e.startDate ? ` (${e.startDate}${e.endDate ? ` - ${e.endDate}` : ""})` : "";
      drawText(`${e.role} - ${e.company}${dates}`, { font: bold, size: 11 });
      if (e.location) drawText(e.location, { size: 9, color: gray });
      for (const resp of e.responsibilities) bulletPoint(resp);
      for (const a of e.achievements) bulletPoint(a);
      y -= 4;
    }
  }

  if (r.projects.length) {
    section("Projects");
    for (const pr of r.projects) {
      ensureSpace(16);
      const tech = pr.technologies?.length ? ` — ${pr.technologies.join(", ")}` : "";
      drawText(`${pr.name}${tech}`, { font: bold, size: 11 });
      if (pr.description) drawText(pr.description, { size: 9.5 });
      for (const resp of pr.responsibilities || []) bulletPoint(resp);
      for (const res of pr.results || []) bulletPoint(res);
      y -= 4;
    }
  }

  if (r.education.length) {
    section("Education");
    for (const ed of r.education) {
      ensureSpace(14);
      const suffix = [ed.dates, ed.gpa ? `GPA: ${ed.gpa}` : ""].filter(Boolean).join(", ");
      drawText(`${ed.degree} - ${ed.institution}${suffix ? ` (${suffix})` : ""}`, { size: 10.5 });
    }
    y -= 4;
  }

  const skillSections = Object.entries(r.skills).filter(([, v]) => v.length > 0);
  if (skillSections.length) {
    section("Skills");
    for (const [cat, list] of skillSections) {
      ensureSpace(12);
      drawText(`${label(cat)}: ${list.join(", ")}`, { size: 10 });
    }
    y -= 4;
  }

  if (r.certifications.length) {
    section("Certifications");
    for (const c of r.certifications) bulletPoint(c);
  }

  if (r.achievements.length) {
    section("Achievements");
    for (const a of r.achievements) bulletPoint(a);
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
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
