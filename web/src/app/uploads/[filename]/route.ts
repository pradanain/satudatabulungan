import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { NextResponse } from "next/server";
import { getCandidateLocalUploadsDirs } from "@/lib/utils/local-store-path";

export const dynamic = "force-dynamic";

const SAFE_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

function inferMimeType(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".csv") return "text/csv; charset=utf-8";
  if (ext === ".xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === ".json") return "application/json; charset=utf-8";
  return "application/octet-stream";
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  if (!filename || !SAFE_FILENAME_PATTERN.test(filename) || filename.includes("..")) {
    return NextResponse.json(
      { success: false, error: "Nama berkas tidak valid." },
      { status: 400 },
    );
  }

  for (const candidateDir of getCandidateLocalUploadsDirs()) {
    const rootDir = resolve(candidateDir);
    const resolvedFile = resolve(rootDir, filename);
    if (!resolvedFile.startsWith(`${rootDir}${sep}`)) {
      continue;
    }

    try {
      const buffer = await readFile(resolvedFile);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": inferMimeType(filename),
          "Content-Length": String(buffer.length),
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // Try next candidate directory.
    }
  }

  return NextResponse.json(
    { success: false, error: "Berkas tidak ditemukan." },
    { status: 404 },
  );
}
