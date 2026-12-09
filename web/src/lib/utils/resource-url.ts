import type { DatasetFormat, DatasetPreview, DatasetResource } from "@/lib/types/dataset";
import { sanitizeStoredText } from "@/lib/utils/input-sanitizer";

const ALLOWED_RESOURCE_FORMATS: DatasetFormat[] = ["CSV", "XLSX", "PDF", "API", "JSON"];

export function validateResourceUrl(value: string): { valid: true } | { valid: false; error: string } {
  const trimmed = value.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: "Field 'resourceUrl' wajib diisi.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: "Field 'resourceUrl' harus berupa URL yang valid (http/https).",
    };
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return {
      valid: false,
      error: "Field 'resourceUrl' hanya mendukung protokol http:// atau https://.",
    };
  }

  if (!parsed.hostname) {
    return {
      valid: false,
      error: "Field 'resourceUrl' harus memiliki hostname yang valid.",
    };
  }

  return { valid: true };
}

function hasUnsafePathChars(value: string): boolean {
  return value.includes("..") || value.includes("\\") || value.includes("%") || value.includes("\0");
}

export function validateDatasetResourceEntryUrl(
  value: string,
): { valid: true } | { valid: false; error: string } {
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: false, error: "URL resource tidak boleh kosong." };
  }

  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return { valid: true };
  }

  if (/^\/api\/3\/action\/package_show\?id=[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return { valid: true };
  }

  const httpCheck = validateResourceUrl(trimmed);
  if (!httpCheck.valid) {
    return {
      valid: false,
      error: "Field 'resources' memuat URL yang tidak valid. Gunakan http(s):// atau path /uploads/ yang sah.",
    };
  }

  return { valid: true };
}

export function validateOptionalAssetUrl(
  value: unknown,
  fieldName: string,
): { valid: true; value: string } | { valid: false; error: string } {
  if (value === undefined || value === null) {
    return { valid: true, value: "" };
  }

  if (typeof value !== "string") {
    return { valid: false, error: `Field '${fieldName}' tidak valid.` };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: true, value: "" };
  }

  if (trimmed.startsWith("/")) {
    if (hasUnsafePathChars(trimmed)) {
      return { valid: false, error: `Field '${fieldName}' memuat path tidak valid.` };
    }

    if (
      /^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed) ||
      /^\/berita\/[a-zA-Z0-9._-]+$/.test(trimmed) ||
      /^\/assets\/[a-zA-Z0-9./_-]+$/.test(trimmed)
    ) {
      return { valid: true, value: trimmed };
    }

    return { valid: false, error: `Field '${fieldName}' hanya mengizinkan path aset lokal yang sah.` };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: `Field '${fieldName}' harus berupa URL yang valid (http/https).` };
  }

  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    return { valid: false, error: `Field '${fieldName}' hanya mendukung protokol http:// atau https://.` };
  }

  return { valid: true, value: trimmed };
}

export function sanitizeDatasetResourcesAndPreview(
  resources?: unknown,
  preview?: unknown,
): { resources?: DatasetResource[]; preview?: DatasetPreview } {
  let sanitizedResources: DatasetResource[] | undefined;
  if (resources !== undefined) {
    if (!Array.isArray(resources)) {
      throw new Error("Field 'resources' tidak valid.");
    }
    if (resources.length > 25) {
      throw new Error("Field 'resources' maksimum 25 item.");
    }

    sanitizedResources = resources.map((raw, index) => {
      if (!raw || typeof raw !== "object") {
        throw new Error("Field 'resources' tidak valid.");
      }

      const item = raw as Partial<DatasetResource>;
      const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
      const urlCheck = validateDatasetResourceEntryUrl(rawUrl);
      if (!urlCheck.valid) {
        throw new Error(urlCheck.error);
      }

      const formatCandidate =
        typeof item.format === "string" ? item.format.trim().toUpperCase() : "";
      if (!ALLOWED_RESOURCE_FORMATS.includes(formatCandidate as DatasetFormat)) {
        throw new Error("Field 'resources' memuat format yang tidak valid.");
      }

      const safeName = sanitizeStoredText(typeof item.name === "string" ? item.name : "") || `Resource ${index + 1}`;
      const safeDescription =
        sanitizeStoredText(typeof item.description === "string" ? item.description : "") ||
        "Resource dataset";
      const safeId =
        sanitizeStoredText(typeof item.id === "string" ? item.id : "").replace(/[^a-zA-Z0-9._-]/g, "-") ||
        `resource-${index + 1}`;
      const safeSizeLabel =
        sanitizeStoredText(typeof item.sizeLabel === "string" ? item.sizeLabel : "") || "N/A";

      return {
        id: safeId,
        name: safeName,
        description: safeDescription,
        format: formatCandidate as DatasetFormat,
        url: rawUrl,
        sizeLabel: safeSizeLabel,
        lastUpdated: typeof item.lastUpdated === "string" ? item.lastUpdated : undefined,
      };
    });
  }

  let sanitizedPreview: DatasetPreview | undefined;
  if (preview !== undefined && preview !== null) {
    if (typeof preview !== "object") {
      throw new Error("Field 'preview' tidak valid.");
    }

    const rawPreview = preview as Partial<DatasetPreview>;
    const rawColumns = Array.isArray(rawPreview.columns) ? rawPreview.columns.slice(0, 60) : undefined;
    const rawRows = Array.isArray(rawPreview.rows) ? rawPreview.rows.slice(0, 500) : [];
    const rawPoints = Array.isArray(rawPreview.points) ? rawPreview.points.slice(0, 100) : [];
    const rawInsights = Array.isArray(rawPreview.insights) ? rawPreview.insights.slice(0, 12) : [];

    sanitizedPreview = {
      ...rawPreview,
      chartTitle:
        typeof rawPreview.chartTitle === "string"
          ? sanitizeStoredText(rawPreview.chartTitle)
          : undefined,
      chartUnit:
        typeof rawPreview.chartUnit === "string"
          ? sanitizeStoredText(rawPreview.chartUnit)
          : undefined,
      sheetName:
        typeof rawPreview.sheetName === "string"
          ? sanitizeStoredText(rawPreview.sheetName)
          : undefined,
      columns: rawColumns?.map((col) => ({
        ...col,
        key: sanitizeStoredText(String(col.key ?? "")),
        label: sanitizeStoredText(String(col.label ?? "")),
        group: col.group ? sanitizeStoredText(String(col.group)) : undefined,
        isNumeric: Boolean(col.isNumeric),
      })),
      rows: rawRows.map((row) => ({
        ...row,
        area: sanitizeStoredText(String(row.area ?? "")),
      })),
      points: rawPoints.map((point) => ({
        label: sanitizeStoredText(String(point.label ?? "")),
        value: Number.isFinite(Number(point.value)) ? Number(point.value) : 0,
      })),
      insights: rawInsights.map((insight) => ({
        label: sanitizeStoredText(String(insight.label ?? "")),
        value: sanitizeStoredText(String(insight.value ?? "")),
        description: sanitizeStoredText(String(insight.description ?? "")),
      })),
    };
  }

  return {
    resources: sanitizedResources,
    preview: sanitizedPreview,
  };
}
