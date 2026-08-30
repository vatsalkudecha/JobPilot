import { NextRequest } from "next/server";
import fs from "fs";
import path from "path";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Secure file download for generated files. ONLY serves files under the data dir,
 * preventing arbitrary path traversal.
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams.get("path");
  if (!p) return new Response("Missing path", { status: 400 });

  const dataDirReal = path.resolve(config.dataDir);
  const filePath = path.resolve(p);
  if (filePath !== dataDirReal && !filePath.startsWith(dataDirReal + path.sep)) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return new Response("Not found", { status: 404 });
  }

  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === ".pdf" ? "application/pdf" : ext === ".docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "text/plain";

  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="${path.basename(filePath)}"`,
      "Content-Length": String(buf.length),
    },
  });
}
