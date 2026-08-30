import fs from "fs";
import path from "path";
import crypto from "crypto";
import { config } from "@/lib/config";
import { redact } from "@/lib/redact";

export type FileKind = "pdf" | "docx" | "txt";

export function detectKind(fileName: string): FileKind {
  const ext = (path.extname(fileName) || "").toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (ext === ".docx" || ext === ".doc") return "docx";
  return "txt";
}

export function ensureDataDirs(): void {
  for (const dir of ["uploads", "resumes", "backups", "generated"]) {
    const p = path.join(config.dataDir, dir);
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  }
}

export function sha256(content: Buffer | string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

/** Save an uploaded raw file to data/uploads; returns {path, hash}. */
export function saveUpload(fileName: string, buffer: Buffer): { path: string; hash: string } {
  ensureDataDirs();
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const dest = path.join(config.dataDir, "uploads", `${Date.now()}_${safeName}`);
  fs.writeFileSync(dest, buffer);
  return { path: dest, hash: sha256(buffer) };
}

/** Read a file as plain text (for PDF/DOCX, the caller handles concentration). */
export function readTextFile(p: string): string {
  return fs.readFileSync(p, "utf-8");
}

/** Extract plain text from a stored file given its kind. */
export async function extractTextFromFile(
  filePath: string,
  kind: FileKind
): Promise<string> {
  const buffer = fs.readFileSync(filePath);
  return extractText(buffer, kind);
}

/**
 * Extract plain text from a buffer of given kind.
 * Uses server-only packages (bundled via next serverExternalPackages).
 */
export async function extractText(buffer: Buffer, kind: FileKind): Promise<string> {
  if (kind === "txt") {
    return buffer.toString("utf-8");
  }
  if (kind === "docx") {
    const mammoth = (await import("mammoth")).default;
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }
  if (kind === "pdf") {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer as unknown as Uint8Array });
    try {
      const result = await parser.getText();
      return result.text || "";
    } finally {
      await parser.destroy();
    }
  }
  throw new Error(`Unsupported file kind: ${kind}`);
}

/** Log a helper that never includes raw content (avoids leaking personal docs). */
export function safeFileLog(message: string): void {
  console.log(redact(message));
}
