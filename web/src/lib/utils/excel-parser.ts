import type {
  DatasetFormat,
  DatasetInsight,
  DatasetPreview,
  DatasetPreviewColumn,
  DatasetPreviewPoint,
  DatasetPreviewRow,
} from "@/lib/types/dataset";
import { spreadsheetCellToText } from "@/lib/utils/spreadsheet";

export interface MergeRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface ParsedSheet {
  name: string;
  /** Raw cell text with merged cells only populated at top-left (other cells in merge are "") */
  rawRows: string[][];
  /** Cell text where horizontal/vertical merges are expanded to all cells in the merge */
  filledRows: string[][];
  merges: MergeRange[];
  totalRows: number;
  totalCols: number;
  detectedHeaderStart: number;
  detectedHeaderEnd: number;
  warnings: string[];
}

export interface ParsedWorkbook {
  sheets: ParsedSheet[];
  format: DatasetFormat;
}

export interface SheetPreviewOptions {
  headerStartRow?: number;
  headerEndRow?: number;
  forwardFillMergedData?: boolean;
  skipSummaryRows?: boolean;
  maxPreviewRows?: number;
}

const MAX_DEFAULT_PREVIEW_ROWS = 2000;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function colLettersToIndex(letters: string): number {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

function parseA1Range(range: string): MergeRange | null {
  const match = range.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
  if (!match) return null;
  const left = colLettersToIndex(match[1]);
  const top = Number(match[2]) - 1;
  const right = colLettersToIndex(match[3]);
  const bottom = Number(match[4]) - 1;
  if (top < 0 || left < 0 || bottom < top || right < left) return null;
  return { top, left, bottom, right };
}

function extractExcelJsCellValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (value instanceof Date) {
      return spreadsheetCellToText(value);
    }
    const obj = value as Record<string, unknown>;
    if ("result" in obj && obj.result !== undefined) {
      return extractExcelJsCellValue(obj.result);
    }
    if ("richText" in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (typeof part === "object" && part && "text" in part ? String((part as { text: unknown }).text ?? "") : ""))
        .join("")
        .trim();
    }
    if ("text" in obj && typeof obj.text === "string") {
      return obj.text.trim();
    }
    if ("error" in obj) {
      return "";
    }
  }
  return spreadsheetCellToText(value);
}

/**
 * Parse localized numeric strings cleanly:
 * - "1.234" (Indonesian thousands) -> 1234
 * - "1.234,56" -> 1234.56
 * - "1,234.56" -> 1234.56
 * - "1234.5" -> 1234.5
 * - "45,2%" -> 45.2
 */
export function parseLocalizedNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "—" || trimmed === "N/A" || trimmed === "n/a") {
    return null;
  }

  // Strip currency / percent symbols and whitespace
  const cleaned = trimmed.replace(/^Rp\.?\s*/i, "").replace(/%$/, "").replace(/\s+/g, "");
  if (!/^-?[\d.,]+$/.test(cleaned)) {
    return null;
  }

  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  let normalized = cleaned;
  if (hasDot && hasComma) {
    // Whichever appears last is the decimal separator
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasDot) {
    // Multiple dots (e.g. 1.234.567) or single dot followed by exactly 3 digits (e.g. 1.250) -> thousands separator
    const parts = cleaned.split(".");
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3)) {
      normalized = cleaned.replace(/\./g, "");
    }
  } else if (hasComma) {
    const parts = cleaned.split(",");
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3)) {
      normalized = cleaned.replace(/,/g, "");
    } else {
      normalized = cleaned.replace(",", ".");
    }
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function isSummaryLabel(label: string): boolean {
  const lower = label.trim().toLowerCase();
  return (
    lower === "total" ||
    lower === "jumlah" ||
    lower === "subtotal" ||
    lower === "sub total" ||
    lower === "rata-rata" ||
    lower === "rata rata" ||
    lower.startsWith("total ") ||
    lower.startsWith("jumlah ") ||
    lower.startsWith("kabupaten bulungan")
  );
}

function isSerialIndexHeader(label: string): boolean {
  const lower = label.trim().toLowerCase();
  return lower === "no" || lower === "no." || lower === "#" || lower === "nomor";
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === delimiter && !inQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  values.push(current.trim());
  return values;
}

function parseCsvText(text: string): string[][] {
  const cleanText = text.replace(/^\uFEFF/, "");
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const sampleLine = lines[0];
  const commaCount = (sampleLine.match(/,/g) || []).length;
  const semiCount = (sampleLine.match(/;/g) || []).length;
  const tabCount = (sampleLine.match(/\t/g) || []).length;
  const delimiter = tabCount > Math.max(commaCount, semiCount) ? "\t" : semiCount > commaCount ? ";" : ",";
  return lines.map((line) => parseCsvLine(line, delimiter));
}

// ─── Header Detection ────────────────────────────────────────────────────────

function isTitleOrBannerRow(
  rowIdx: number,
  rawRow: string[],
  merges: MergeRange[],
  totalCols: number,
): boolean {
  const nonEmpty = rawRow.filter((c) => c !== "");
  if (nonEmpty.length === 0) return true;

  // Single non-empty cell in a multi-column sheet is almost always a title / kop surat
  if (nonEmpty.length === 1 && totalCols >= 2) {
    return true;
  }

  // Wide merge covering >= 65% of the table width in a single row
  const wideMerge = merges.find(
    (m) => m.top === rowIdx && m.bottom === rowIdx && m.right - m.left + 1 >= Math.max(2, Math.ceil(totalCols * 0.65)),
  );
  if (wideMerge && nonEmpty.length <= 2) {
    return true;
  }

  return false;
}

function detectHeaderBounds(
  rawRows: string[][],
  filledRows: string[][],
  merges: MergeRange[],
  totalCols: number,
): { start: number; end: number } {
  const scanLimit = Math.min(rawRows.length, 15);
  let headerStart = 0;

  for (let r = 0; r < scanLimit; r++) {
    const rawRow = rawRows[r] ?? [];
    const filledRow = filledRows[r] ?? [];
    if (filledRow.every((c) => c === "")) continue;
    if (isTitleOrBannerRow(r, rawRow, merges, totalCols)) continue;

    // Found first non-title row with >= 2 columns of content
    const nonEmptyCount = filledRow.filter((c) => c !== "").length;
    if (nonEmptyCount >= 2 || totalCols === 1) {
      headerStart = r;
      break;
    }
  }

  let headerEnd = headerStart;

  // Check if merges starting at headerStart (or spanning through it) extend downward
  for (const m of merges) {
    if (m.top >= headerStart && m.top <= headerEnd) {
      // Vertical merge in header (e.g. Kecamatan merged A3:A4) or horizontal group merge (B3:D3)
      if (m.bottom > headerEnd && m.bottom <= headerStart + 2) {
        headerEnd = m.bottom;
      } else if (m.right > m.left && m.top === headerStart && headerStart + 1 < rawRows.length) {
        // A horizontal parent group merge implies there is at least 1 child header row below it
        const nextRow = filledRows[headerStart + 1] ?? [];
        const nextNonEmpty = nextRow.filter((c) => c !== "");
        // Make sure next row looks like header labels (not mostly large data numbers unless years)
        const looksLikeHeader = nextNonEmpty.some((c) => {
          if (/^(19|20)\d{2}$/.test(c)) return true;
          return parseLocalizedNumber(c) === null;
        });
        if (looksLikeHeader) {
          headerEnd = Math.max(headerEnd, headerStart + 1);
        }
      }
    }
  }

  // Fallback for unmerged 2-row headers (e.g. row below has empty col 0 and year/sub-labels)
  if (headerEnd === headerStart && headerStart + 1 < rawRows.length) {
    const nextRaw = rawRows[headerStart + 1] ?? [];
    const col0Empty = (nextRaw[0] ?? "") === "";
    const otherCells = nextRaw.slice(1).filter((c) => c !== "");
    const allLookLikeSubheaders =
      otherCells.length >= 2 &&
      otherCells.every((c) => /^(19|20)\d{2}$/.test(c) || parseLocalizedNumber(c) === null);
    if (col0Empty && allLookLikeSubheaders) {
      headerEnd = headerStart + 1;
    }
  }

  return { start: headerStart, end: headerEnd };
}

function buildSheetFromGrid(
  name: string,
  rawRows: string[][],
  merges: MergeRange[],
): ParsedSheet {
  const totalRows = rawRows.length;
  let totalCols = 0;
  for (const row of rawRows) {
    if (row.length > totalCols) totalCols = row.length;
  }

  // Pad all rows to uniform width
  const paddedRaw = rawRows.map((row) => {
    const copy = row.slice();
    while (copy.length < totalCols) copy.push("");
    return copy;
  });

  // Expand merges into filledRows
  const filledRows = paddedRaw.map((row) => row.slice());
  for (const m of merges) {
    const masterVal = paddedRaw[m.top]?.[m.left] ?? "";
    for (let r = m.top; r <= Math.min(m.bottom, totalRows - 1); r++) {
      for (let c = m.left; c <= Math.min(m.right, totalCols - 1); c++) {
        if (filledRows[r][c] === "") {
          filledRows[r][c] = masterVal;
        }
      }
    }
  }

  // Trim completely empty trailing columns
  while (totalCols > 1 && filledRows.every((row) => (row[totalCols - 1] ?? "") === "")) {
    totalCols -= 1;
    for (let r = 0; r < totalRows; r++) {
      paddedRaw[r].pop();
      filledRows[r].pop();
    }
  }

  const { start, end } = detectHeaderBounds(paddedRaw, filledRows, merges, totalCols);

  const warnings: string[] = [];
  if (merges.length > 0) {
    warnings.push(`Terdeteksi ${merges.length} sel tergabung (merge) yang dinormalisasi otomatis.`);
  }
  if (start > 0) {
    warnings.push(`Baris kop/judul (baris 1–${start}) dilewati otomatis.`);
  }
  if (end > start) {
    warnings.push(`Terdeteksi header bertingkat (baris ${start + 1}–${end + 1}).`);
  }

  return {
    name,
    rawRows: paddedRaw,
    filledRows,
    merges,
    totalRows,
    totalCols,
    detectedHeaderStart: start,
    detectedHeaderEnd: end,
    warnings,
  };
}

// ─── Public Workbook Parser ──────────────────────────────────────────────────

export async function parseWorkbookFromBuffer(
  data: ArrayBuffer | Uint8Array,
  format: DatasetFormat,
): Promise<ParsedWorkbook> {
  if (format === "CSV") {
    const decoder = new TextDecoder("utf-8");
    const text = decoder.decode(data instanceof Uint8Array ? data : new Uint8Array(data));
    const grid = parseCsvText(text);
    return {
      format,
      sheets: [buildSheetFromGrid("Data", grid, [])],
    };
  }

  if (format === "XLSX") {
    const ExcelJSModule = await import("exceljs/dist/exceljs.min.js");
    const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
    const workbook = new ExcelJS.Workbook();
    // ExcelJS accepts ArrayBuffer or Node Buffer
    await workbook.xlsx.load(data as ArrayBuffer);

    const sheets: ParsedSheet[] = [];

    workbook.eachSheet((worksheet) => {
      const rowCount = worksheet.rowCount;
      const colCount = worksheet.columnCount;
      if (rowCount === 0 || colCount === 0) return;

      // Parse merge ranges from worksheet.model.merges
      const modelMerges = (worksheet.model as { merges?: string[] } | undefined)?.merges ?? [];
      const merges: MergeRange[] = [];
      for (const rangeStr of modelMerges) {
        const parsed = parseA1Range(rangeStr);
        if (parsed) merges.push(parsed);
      }

      // Build raw grid (only populate top-left cell for merged ranges)
      const rawRows: string[][] = [];
      for (let r = 1; r <= rowCount; r++) {
        const row = worksheet.getRow(r);
        const cells: string[] = [];
        for (let c = 1; c <= colCount; c++) {
          const cell = row.getCell(c);
          // If cell is merged and is NOT its own master, keep raw empty so we preserve merge structure
          if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
            cells.push("");
          } else {
            cells.push(extractExcelJsCellValue(cell.value));
          }
        }
        rawRows.push(cells);
      }

      // Trim completely empty trailing rows
      while (rawRows.length > 0 && rawRows[rawRows.length - 1].every((c) => c === "")) {
        rawRows.pop();
      }

      if (rawRows.length > 0) {
        sheets.push(buildSheetFromGrid(worksheet.name || `Sheet ${sheets.length + 1}`, rawRows, merges));
      }
    });

    return {
      format,
      sheets,
    };
  }

  return { format, sheets: [] };
}

// ─── Preview Builder ─────────────────────────────────────────────────────────

export function buildDatasetPreviewFromSheet(
  sheet: ParsedSheet,
  options: SheetPreviewOptions = {},
): DatasetPreview {
  const headerStart = Math.max(0, Math.min(options.headerStartRow ?? sheet.detectedHeaderStart, Math.max(0, sheet.totalRows - 1)));
  const headerEnd = Math.max(headerStart, Math.min(options.headerEndRow ?? sheet.detectedHeaderEnd, Math.max(0, sheet.totalRows - 1)));
  const forwardFillMergedData = options.forwardFillMergedData ?? true;
  const skipSummaryRows = options.skipSummaryRows ?? false;
  const maxPreviewRows = options.maxPreviewRows ?? MAX_DEFAULT_PREVIEW_ROWS;

  if (sheet.totalRows === 0 || sheet.totalCols === 0) {
    return { points: [], rows: [], insights: [], sheetName: sheet.name };
  }

  // 1. Build column definitions from headerStart..headerEnd using filledRows
  interface RawColDef {
    colIdx: number;
    group?: string;
    label: string;
    fullLabel: string;
  }

  const rawCols: RawColDef[] = [];
  for (let c = 0; c < sheet.totalCols; c++) {
    const levels: string[] = [];
    for (let r = headerStart; r <= headerEnd; r++) {
      const val = (sheet.filledRows[r]?.[c] ?? "").trim();
      if (val && levels[levels.length - 1] !== val) {
        levels.push(val);
      }
    }

    let group: string | undefined;
    let label: string;
    if (levels.length === 0) {
      label = `Kolom ${c + 1}`;
    } else if (levels.length === 1) {
      label = levels[0];
    } else {
      group = levels.slice(0, -1).join(" / ");
      label = levels[levels.length - 1];
    }

    const fullLabel = group ? `${group} - ${label}` : label;
    rawCols.push({ colIdx: c, group, label, fullLabel });
  }

  // 2. Extract data rows
  const sourceRows = forwardFillMergedData ? sheet.filledRows : sheet.rawRows;
  const rawDataRows = sourceRows
    .slice(headerEnd + 1)
    .filter((row) => row.some((cell) => cell.trim() !== ""));

  if (rawDataRows.length === 0) {
    return { points: [], rows: [], insights: [], sheetName: sheet.name };
  }

  // Check if col 0 is a pure serial number ("No") column
  let activeCols = rawCols;
  if (rawCols.length >= 2 && isSerialIndexHeader(rawCols[0].label)) {
    const sample = rawDataRows.slice(0, 10).map((r) => r[0] ?? "").filter((v) => v !== "");
    const mostlyInts = sample.length > 0 && sample.every((v) => /^\d+\.?$/.test(v));
    if (mostlyInts) {
      activeCols = rawCols.slice(1);
    }
  }

  // 3. Determine numeric columns from actual data values
  const numericByColIdx = new Map<number, boolean>();
  for (let idx = 0; idx < activeCols.length; idx++) {
    const col = activeCols[idx];
    if (idx === 0) {
      numericByColIdx.set(col.colIdx, false);
      continue;
    }
    const nonEmptyValues = rawDataRows
      .slice(0, 50)
      .map((r) => (r[col.colIdx] ?? "").trim())
      .filter((v) => v !== "" && v !== "-" && v !== "—");
    if (nonEmptyValues.length === 0) {
      numericByColIdx.set(col.colIdx, false);
      continue;
    }
    const numericCount = nonEmptyValues.filter((v) => parseLocalizedNumber(v) !== null).length;
    numericByColIdx.set(col.colIdx, numericCount / nonEmptyValues.length >= 0.7);
  }

  // 4. Assign semantic keys (area, male, female, total, col_N)
  const columns: DatasetPreviewColumn[] = [];
  let assignedMale = false;
  let assignedFemale = false;
  let assignedTotal = false;

  const colKeyByIdx = new Map<number, string>();

  activeCols.forEach((col, i) => {
    const isNum = numericByColIdx.get(col.colIdx) ?? false;
    let key: string;
    if (i === 0) {
      key = "area";
    } else {
      const lower = col.fullLabel.toLowerCase();
      if (isNum && !assignedMale && (lower.includes("laki") || lower.includes("male") || lower.includes("pria"))) {
        key = "male";
        assignedMale = true;
      } else if (isNum && !assignedFemale && (lower.includes("perempuan") || lower.includes("female") || lower.includes("wanita"))) {
        key = "female";
        assignedFemale = true;
      } else if (isNum && !assignedTotal && (lower === "jumlah" || lower === "total" || lower.endsWith("- jumlah") || lower.endsWith("- total"))) {
        key = "total";
        assignedTotal = true;
      } else {
        key = `col_${i}`;
      }
    }

    colKeyByIdx.set(col.colIdx, key);
    columns.push({
      key,
      label: col.label,
      ...(col.group ? { group: col.group } : {}),
      isNumeric: isNum,
    });
  });

  // 5. Build DatasetPreviewRow[]
  const rows: DatasetPreviewRow[] = [];
  const limitedDataRows = rawDataRows.slice(0, maxPreviewRows);

  for (let rIdx = 0; rIdx < limitedDataRows.length; rIdx++) {
    const row = limitedDataRows[rIdx];
    const primaryCol = activeCols[0];
    const areaVal = (row[primaryCol.colIdx] ?? "").trim() || `Baris ${rIdx + 1}`;

    if (skipSummaryRows && isSummaryLabel(areaVal)) {
      continue;
    }

    let male: number | undefined;
    let female: number | undefined;
    let explicitTotal: number | undefined;
    let numericSum = 0;
    const values: Record<string, number | string> = {};

    for (let i = 1; i < activeCols.length; i++) {
      const col = activeCols[i];
      const key = colKeyByIdx.get(col.colIdx)!;
      const isNum = numericByColIdx.get(col.colIdx) ?? false;
      const rawCell = (row[col.colIdx] ?? "").trim();

      if (isNum) {
        const parsed = parseLocalizedNumber(rawCell);
        const val = parsed ?? 0;
        if (key === "male") {
          male = val;
        } else if (key === "female") {
          female = val;
        } else if (key === "total") {
          explicitTotal = val;
        } else {
          values[key] = parsed !== null ? parsed : rawCell || "-";
        }
        if (parsed !== null && key !== "total") {
          numericSum += parsed;
        }
      } else {
        values[key] = rawCell || "-";
      }
    }

    const total = explicitTotal !== undefined ? explicitTotal : numericSum;

    const rowObj: DatasetPreviewRow = {
      area: areaVal,
      total,
      ...(male !== undefined ? { male } : {}),
      ...(female !== undefined ? { female } : {}),
      ...(Object.keys(values).length > 0 ? { values } : {}),
    };
    rows.push(rowObj);
  }

  // 6. Build chart points (exclude summary rows like "Total"/"Jumlah" so charts aren't skewed)
  const chartRows = rows.filter((r) => !isSummaryLabel(r.area));
  const points: DatasetPreviewPoint[] = chartRows
    .slice(0, 20)
    .map((r) => ({ label: r.area, value: r.total }))
    .filter((p) => Number.isFinite(p.value));

  // 7. Build insights
  const grandTotal = chartRows.reduce((acc, r) => acc + r.total, 0);
  const sortedByTotal = [...chartRows].sort((a, b) => b.total - a.total);
  const topRow = sortedByTotal[0];

  const insights: DatasetInsight[] = [
    {
      label: "Jumlah Baris Data",
      value: `${rows.length.toLocaleString("id-ID")} baris`,
      description: `Terdiri dari ${columns.length} kolom pada sheet "${sheet.name}".`,
    },
  ];

  if (grandTotal > 0) {
    insights.push({
      label: "Total Akumulasi",
      value: grandTotal.toLocaleString("id-ID"),
      description: "Jumlah agregat nilai numerik dari seluruh baris data.",
    });
  }

  if (topRow && topRow.total > 0) {
    insights.push({
      label: "Nilai Tertinggi",
      value: topRow.area,
      description: `Mencatat nilai ${topRow.total.toLocaleString("id-ID")}.`,
    });
  }

  return {
    points,
    rows,
    insights,
    columns,
    sheetName: sheet.name,
  };
}
