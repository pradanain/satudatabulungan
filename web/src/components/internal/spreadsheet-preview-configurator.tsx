"use client";

import { useMemo } from "react";
import { AlertCircle, CheckCircle2, RotateCcw, SlidersHorizontal, Table2 } from "lucide-react";
import type { DatasetPreview, DatasetPreviewColumn, DatasetPreviewRow } from "@/lib/types/dataset";
import type { ParsedWorkbook } from "@/lib/utils/excel-parser";
import { buildGroupedHeaderLayout } from "@/lib/utils/table-header-groups";

export interface SpreadsheetConfigState {
  sheetIndex: number;
  headerStartRow: number; // 0-based
  headerEndRow: number; // 0-based
  forwardFillMergedData: boolean;
  skipSummaryRows: boolean;
}

interface SpreadsheetPreviewConfiguratorProps {
  workbook: ParsedWorkbook | null;
  config: SpreadsheetConfigState;
  preview: DatasetPreview | null;
  onConfigChange: (next: SpreadsheetConfigState) => void;
}

function readPreviewCell(row: DatasetPreviewRow, col: DatasetPreviewColumn): string {
  let val: number | string | undefined;
  if (col.key === "area") val = row.area;
  else if (col.key === "male") val = row.male;
  else if (col.key === "female") val = row.female;
  else if (col.key === "total") val = row.total;
  else val = row.values?.[col.key];

  if (val === null || val === undefined || val === "") return "-";
  if (typeof val === "number") return val.toLocaleString("id-ID");
  return String(val);
}

export function SpreadsheetPreviewConfigurator({
  workbook,
  config,
  preview,
  onConfigChange,
}: SpreadsheetPreviewConfiguratorProps) {
  const activeSheet = workbook?.sheets[config.sheetIndex] ?? null;

  const columns: DatasetPreviewColumn[] = useMemo(() => {
    if (preview?.columns && preview.columns.length > 0) {
      return preview.columns;
    }
    if (!preview?.rows || preview.rows.length === 0) return [];
    const fallback: DatasetPreviewColumn[] = [{ key: "area", label: "Wilayah / Kategori", isNumeric: false }];
    if (preview.rows[0].male !== undefined) fallback.push({ key: "male", label: "Laki-laki", isNumeric: true });
    if (preview.rows[0].female !== undefined) fallback.push({ key: "female", label: "Perempuan", isNumeric: true });
    fallback.push({ key: "total", label: "Total", isNumeric: true });
    return fallback;
  }, [preview]);

  const headerLayout = useMemo(() => buildGroupedHeaderLayout(columns), [columns]);

  if (!workbook && (!preview || preview.rows.length === 0)) {
    return null;
  }

  const maxRowIndex = activeSheet ? Math.max(0, activeSheet.totalRows - 1) : 0;

  const handleSheetChange = (nextIndex: number) => {
    const nextSheet = workbook?.sheets[nextIndex];
    if (!nextSheet) return;
    onConfigChange({
      ...config,
      sheetIndex: nextIndex,
      headerStartRow: nextSheet.detectedHeaderStart,
      headerEndRow: nextSheet.detectedHeaderEnd,
    });
  };

  const handleHeaderStartChange = (oneBasedValue: number) => {
    const zeroBased = Math.max(0, Math.min(oneBasedValue - 1, maxRowIndex));
    onConfigChange({
      ...config,
      headerStartRow: zeroBased,
      headerEndRow: Math.max(zeroBased, config.headerEndRow),
    });
  };

  const handleHeaderEndChange = (oneBasedValue: number) => {
    const zeroBased = Math.max(config.headerStartRow, Math.min(oneBasedValue - 1, maxRowIndex));
    onConfigChange({
      ...config,
      headerEndRow: zeroBased,
    });
  };

  const handleResetAuto = () => {
    if (!activeSheet) return;
    onConfigChange({
      sheetIndex: config.sheetIndex,
      headerStartRow: activeSheet.detectedHeaderStart,
      headerEndRow: activeSheet.detectedHeaderEnd,
      forwardFillMergedData: true,
      skipSummaryRows: false,
    });
  };

  const previewRows = preview?.rows.slice(0, 8) ?? [];

  return (
    <div className="rounded-2xl border border-blue-200/80 bg-[#f7faff] p-4 shadow-xs space-y-4 animate-in fade-in duration-200">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-[#1e3a5f] text-white">
            <Table2 className="size-3.5" />
          </span>
          <div>
            <h4 className="m-0 text-xs font-bold uppercase tracking-wider text-[#1e2f52]">
              Pratinjau &amp; Pengaturan Tabel Publik
            </h4>
            <p className="m-0 text-[11px] text-[#5f7398]">
              {preview
                ? `${preview.rows.length.toLocaleString("id-ID")} baris • ${columns.length} kolom${preview.sheetName ? ` • Sheet "${preview.sheetName}"` : ""}`
                : "Atur baris header agar tampilan tabel publik rapi."}
            </p>
          </div>
        </div>

        {activeSheet && (
          <button
            type="button"
            onClick={handleResetAuto}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6ddeb] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#3b5fb2] transition hover:bg-blue-50"
          >
            <RotateCcw className="size-3" />
            Reset Deteksi Otomatis
          </button>
        )}
      </div>

      {/* Auto-detection notices */}
      {activeSheet && activeSheet.warnings.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {activeSheet.warnings.map((warning, idx) => (
            <span
              key={idx}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-2.5 py-1 text-[11px] font-medium text-amber-800"
            >
              <AlertCircle className="size-3.5 shrink-0 text-amber-600" />
              {warning}
            </span>
          ))}
        </div>
      )}

      {/* Interactive Controls when workbook is loaded */}
      {workbook && activeSheet && (
        <div className="rounded-xl border border-[#d6ddeb] bg-white p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5f7398]">
            <SlidersHorizontal className="size-3.5" />
            Penyesuaian Struktur Excel / CSV
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Sheet selector */}
            {workbook.sheets.length > 1 && (
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-gray-700" htmlFor="excel-sheet-select">
                  Pilih Sheet ({workbook.sheets.length})
                </label>
                <select
                  id="excel-sheet-select"
                  value={config.sheetIndex}
                  onChange={(e) => handleSheetChange(Number(e.target.value))}
                  className="h-9 rounded-lg border border-[#d6ddeb] bg-white px-2.5 text-xs font-medium text-gray-800 focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
                >
                  {workbook.sheets.map((s, idx) => (
                    <option key={`${s.name}-${idx}`} value={idx}>
                      {s.name} ({s.totalRows} baris)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Header Start Row */}
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-gray-700" htmlFor="excel-header-start">
                Mulai Baris Header
              </label>
              <input
                id="excel-header-start"
                type="number"
                min={1}
                max={activeSheet.totalRows}
                value={config.headerStartRow + 1}
                onChange={(e) => handleHeaderStartChange(Number(e.target.value) || 1)}
                className="h-9 rounded-lg border border-[#d6ddeb] bg-white px-2.5 text-xs font-medium text-gray-800 focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              />
              <span className="text-[10px] text-gray-400">Baris di atasnya (kop judul) dilewati.</span>
            </div>

            {/* Header End Row */}
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-gray-700" htmlFor="excel-header-end">
                Akhir Baris Header
              </label>
              <input
                id="excel-header-end"
                type="number"
                min={config.headerStartRow + 1}
                max={activeSheet.totalRows}
                value={config.headerEndRow + 1}
                onChange={(e) => handleHeaderEndChange(Number(e.target.value) || config.headerStartRow + 1)}
                className="h-9 rounded-lg border border-[#d6ddeb] bg-white px-2.5 text-xs font-medium text-gray-800 focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              />
              <span className="text-[10px] text-gray-400">Naikkan jika judul kolom bertingkat/beranak.</span>
            </div>

            {/* Checkboxes */}
            <div className="flex flex-col justify-center gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={config.forwardFillMergedData}
                  onChange={(e) => onConfigChange({ ...config, forwardFillMergedData: e.target.checked })}
                  className="rounded border-gray-300 text-[#4b7fe0] focus:ring-[#4b7fe0]"
                />
                <span>Isi otomatis sel merge vertikal</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={config.skipSummaryRows}
                  onChange={(e) => onConfigChange({ ...config, skipSummaryRows: e.target.checked })}
                  className="rounded border-gray-300 text-[#4b7fe0] focus:ring-[#4b7fe0]"
                />
                <span>Lewati baris Total / Jumlah</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Live Preview Table */}
      {preview && preview.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-[#d6ddeb] bg-white">
          <table className="w-full border-collapse text-xs" style={{ minWidth: `${Math.max(460, columns.length * 120)}px` }}>
            <thead>
              {headerLayout.hasGroups ? (
                <>
                  <tr className="bg-[#f0f5ff] text-[#1e2f52] text-[10px] font-bold uppercase tracking-wider">
                    {headerLayout.topRow.map((cell, idx) => (
                      <th
                        key={cell.key}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        className={`border-b border-r border-[#dce4f2] last:border-r-0 px-3.5 py-2 font-bold ${
                          cell.type === "group"
                            ? "text-center bg-[#e8f0fe]"
                            : cell.column?.isNumeric
                            ? "text-right"
                            : "text-left"
                        } ${idx === 0 ? "sticky left-0 z-20 bg-[#f0f5ff] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""}`}
                      >
                        {cell.label}
                      </th>
                    ))}
                  </tr>
                  <tr className="bg-[#f7faff] text-[#5f7398] text-[10px] font-semibold uppercase tracking-wider">
                    {headerLayout.bottomRow.map((col) => (
                      <th
                        key={`sub-${col.key}`}
                        className={`border-b border-r border-[#dce4f2] last:border-r-0 px-3.5 py-2 ${col.isNumeric ? "text-right" : "text-left"}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </>
              ) : (
                <tr className="bg-[#f5f8ff] text-[#5f7398] uppercase text-[10px] font-bold tracking-wider border-b border-[#e2e8f3]">
                  {columns.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`px-3.5 py-2.5 font-semibold ${col.isNumeric ? "text-right" : "text-left"} ${
                        idx === 0 ? "sticky left-0 z-20 bg-[#f5f8ff] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              )}
            </thead>
            <tbody>
              {previewRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className={`border-b border-gray-100 last:border-0 hover:bg-[#f5f8ff] transition-colors ${
                    rowIdx % 2 === 0 ? "bg-white" : "bg-[#fafbff]"
                  }`}
                >
                  {columns.map((col, colIdx) => (
                    <td
                      key={`${rowIdx}-${col.key}`}
                      className={`px-3.5 py-2 ${
                        col.isNumeric ? "text-right tabular-nums text-gray-700" : "text-left text-gray-700"
                      } ${
                        colIdx === 0
                          ? `sticky left-0 z-10 font-medium text-[#1e2f52] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)] ${
                              rowIdx % 2 === 0 ? "bg-white" : "bg-[#fafbff]"
                            }`
                          : ""
                      }`}
                    >
                      {readPreviewCell(row, col)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-gray-100 bg-gray-50/70 px-3.5 py-2 text-[11px] text-gray-500">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
              <CheckCircle2 className="size-3.5" />
              Siap ditampilkan di portal publik
            </span>
            <span>
              Menampilkan {previewRows.length} dari {preview.rows.length.toLocaleString("id-ID")} baris
            </span>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-4 py-6 text-center text-xs text-amber-800">
          Tidak ada baris data terbaca dengan pengaturan baris header saat ini. Coba turunkan nomor baris header di atas.
        </div>
      )}
    </div>
  );
}
