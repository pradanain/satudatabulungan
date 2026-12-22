"use client";

/**
 * DatasetDetailClient — Client container untuk tab Sumber Data.
 *
 * Urutan section:
 * 1. Dataset dalam Bentuk Tabel
 * 2. Eksplorasi Dataset
 * 3. Visualisasi Geospasial
 *
 * Data dibaca dari preview.rows (DatasetPreviewRow[]).
 * Schema dideteksi secara dinamis — tidak hardcode laki_laki/perempuan/total.
 */

import { useState, useMemo, useCallback, useEffect } from "react";
import dynamic from "next/dynamic";
import { Filter, ChevronDown, Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { DatasetExploration } from "@/components/portal/dataset-exploration";
import type { DatasetPreview, DatasetPreviewColumn } from "@/lib/types/dataset";
import { buildGroupedHeaderLayout } from "@/lib/utils/table-header-groups";
import {
  detectDatasetSchema,
  extractAvailableMetrics,
  extractAvailablePeriods,
  getFilteredDataset,
  aggregateByRegion,
  formatMetricLabel,
  formatNumber,
  isBulunganDistrictName,
  isIndexColumnKey,
  isYearColumnKey,
  parseNumericValue,
} from "@/lib/utils/dataset-schema";

const ChoroplethMap = dynamic(
  () => import("@/components/shared/choropleth-map"),
  { ssr: false },
);

// ─── Konversi DatasetPreviewRow → Record<string, unknown> ────────────────────

function previewRowsToRecords(
  preview: DatasetPreview,
): Record<string, unknown>[] {
  if (!preview.rows || preview.rows.length === 0) return [];

  // Tentukan apakah ada kolom gender atau kolom total/jumlah bawaan
  const hasGender = preview.columns?.some((c) => c.key === "male" || c.key === "female") || 
                    preview.rows.some((r) => r.male !== undefined || r.female !== undefined);
  const hasTotalInColumns = preview.columns?.some((c) => 
    c.key === "total" || 
    c.label.toLowerCase().includes("total") || 
    c.label.toLowerCase().includes("jumlah")
  );

  return preview.rows.map((row) => {
    const base: Record<string, unknown> = {
      wilayah: row.area,
    };
    if (typeof row.male === "number") base.laki_laki = row.male;
    if (typeof row.female === "number") base.perempuan = row.female;
    
    // Hanya tambahkan kolom total jika memang ada di berkas asli, atau jika ini data gender
    if (hasTotalInColumns || hasGender) {
      base.total = row.total;
    }

    // Salin kolom ekstra dari values
    if (row.values) {
      for (const [k, v] of Object.entries(row.values)) {
        if (k === "male" || k === "female" || k === "total") continue;
        base[k] = v;
      }
    }
    return base;
  });
}

// Helper untuk membersihkan judul kolom yang terlalu panjang dan merapikan tulisannya
function cleanColumnLabel(label: string): string {
  if (!label) return "";

  // Cocokkan pola: "Teks Sangat Panjang Sekali (Subheader)"
  const match = label.match(/^(.+?)\s*\((.+?)\)$/);
  let cleaned = label;
  if (match) {
    const prefix = match[1].trim();
    const subheader = match[2].trim();

    // Jika bagian luar tanda kurung sangat panjang (seperti judul tabel), 
    // ambil subheader di dalam tanda kurung saja.
    if (
      prefix.length > 35 || 
      prefix.toLowerCase().includes("jumlah anggota dewan") || 
      prefix.toLowerCase().includes("rekapitulasi") ||
      prefix.toLowerCase().includes("tabel")
    ) {
      cleaned = subheader;
    }
  }

  // Hapus akhiran tahun dalam kurung, seperti " (2025)" atau " (2022-2025)" atau " (2022)"
  cleaned = cleaned.replace(/\s*\(\d{4}(?:-\d{4})?\)$/, "");

  // Format teks agar rapi (Title Case jika ALL CAPS)
  if (cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned)) {
    cleaned = cleaned
      .toLowerCase()
      .split(/[\s_-]+/)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  return cleaned;
}

// ─── Komponen Tabel Dinamis ───────────────────────────────────────────────────

const FOOTNOTE_ROW_PATTERN = /^(sumber(\s+data)?|catatan|keterangan|ket\.?|source|note)\s*[:\-]/i;

function splitDataAndSourceNotes(
  records: Record<string, unknown>[],
): { records: Record<string, unknown>[]; sourceNotes: string[] } {
  const cleanRecords: Record<string, unknown>[] = [];
  const sourceNotes: string[] = [];

  for (const row of records) {
    const firstVal = String(row.wilayah ?? "").trim();
    if (firstVal && FOOTNOTE_ROW_PATTERN.test(firstVal)) {
      sourceNotes.push(firstVal);
      continue;
    }
    cleanRecords.push(row);
  }

  return { records: cleanRecords, sourceNotes };
}

function DynamicTable({
  data,
  schema,
  selectedMetric,
  selectedPeriod,
  columns,
  title,
  organization,
  topic,
  lastUpdated,
  sourceNotes = [],
}: {
  data: Record<string, unknown>[];
  schema: ReturnType<typeof detectDatasetSchema>;
  selectedMetric: string;
  selectedPeriod: string;
  columns?: DatasetPreview["columns"];
  title?: string;
  organization?: string;
  topic?: string;
  lastUpdated?: string;
  sourceNotes?: string[];
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  // Semua kolom sesuai urutan kolom dari spreadsheet (metadata preview.columns) dengan fallback pengurutan cerdas
  const allColumns = useMemo(() => {
    let keys: string[] = [];
    if (columns && columns.length > 0) {
      keys = columns
        .map((col) => {
          let key = col.key;
          if (key === "area") key = "wilayah";
          else if (key === "male") key = "laki_laki";
          else if (key === "female") key = "perempuan";
          return { key, label: col.label };
        })
        .filter((item) => {
          if (!data.length) return false;
          return item.key in data[0];
        })
        .filter((item, _idx, arr) => {
          // Sembunyikan kolom nomor urut (NO / NOMOR / URUT) agar fokus ke data utama
          if (arr.length <= 2) return true;
          return !isIndexColumnKey(item.key, item.label);
        })
        .map((item) => item.key);
      // Jika metadata kolom tersedia, pertahankan urutan persis dari sumber.
      return keys;
    }

    if (!data.length) return [];
    keys = Object.keys(data[0]);

    // Fallback untuk dataset lama yang tidak memiliki metadata kolom.
    return keys.sort((a, b) => {
      const aLower = a.toLowerCase();
      const bLower = b.toLowerCase();

      const isAFirst = aLower === "wilayah" || aLower === "kecamatan" || aLower === "area" || aLower === "nama";
      const isBFirst = bLower === "wilayah" || bLower === "kecamatan" || bLower === "area" || bLower === "nama";
      const isALast = aLower === "total" || aLower === "jumlah";
      const isBLast = bLower === "total" || bLower === "jumlah";

      if (isAFirst && !isBFirst) return -1;
      if (isBFirst && !isAFirst) return 1;
      if (isALast && !isBLast) return 1;
      if (isBLast && !isALast) return -1;

      // Jika keduanya angka (tahun), urutkan secara numerik
      const aNum = Number(a);
      const bNum = Number(b);
      if (!isNaN(aNum) && !isNaN(bNum)) {
        return aNum - bNum;
      }

      return a.localeCompare(b);
    });
  }, [columns, data]);

  const columnLabels = useMemo(() => {
    const map = new Map<string, string>();

    // Tentukan label default untuk kolom pertama berdasarkan isinya secara dinamis
    let firstColLabel = "Wilayah / Kecamatan";
    if (data.length > 0) {
      const sampleValues = data.map((r) => String(r.wilayah || r.area || "").toLowerCase());
      const hasPartai = sampleValues.some((v) => v.includes("partai") || v.includes("golkar") || v.includes("pdi") || v.includes("gerindra"));
      const hasOPD = sampleValues.some((v) => v.includes("dinas") || v.includes("badan") || v.includes("kantor") || v.includes("sekretariat") || v.includes("opd"));
      
      if (hasPartai) {
        firstColLabel = "Partai Politik";
      } else if (hasOPD) {
        firstColLabel = "Produsen Data / OPD";
      } else {
        const isKecamatanOnly = sampleValues.some((v) => v.includes("peso") || v.includes("selor") || v.includes("sekatak") || v.includes("bunyu"));
        if (isKecamatanOnly) {
          firstColLabel = "Kecamatan";
        }
      }
    }

    if (columns) {
      columns.forEach((col) => {
        let key = col.key;
        if (key === "area") key = "wilayah";
        else if (key === "male") key = "laki_laki";
        else if (key === "female") key = "perempuan";

        let label = cleanColumnLabel(col.label);
        // Jika kolom pertama generic, ganti dengan yang semantik berdasarkan deteksi isi
        if (key === "wilayah" && (label === "Wilayah / Kecamatan" || label === "Wilayah" || label === "Kecamatan" || !label)) {
          label = firstColLabel;
        }
        map.set(key, label);
      });
    }

    if (!map.has("wilayah")) {
      map.set("wilayah", firstColLabel);
    }
    return map;
  }, [columns, data]);

  // Bangun layout header bertingkat (jika kolom memiliki atribut group)
  const headerLayout = useMemo(() => {
    const groupByKey = new Map<string, string>();
    if (columns) {
      columns.forEach((col) => {
        if (!col.group) return;
        let key = col.key;
        if (key === "area") key = "wilayah";
        else if (key === "male") key = "laki_laki";
        else if (key === "female") key = "perempuan";
        groupByKey.set(key, col.group);
      });
    }

    const mappedColumns: DatasetPreviewColumn[] = allColumns.map((key) => ({
      key,
      label: columnLabels.get(key) || formatMetricLabel(key),
      group: groupByKey.get(key),
    }));

    return buildGroupedHeaderLayout(mappedColumns);
  }, [allColumns, columns, columnLabels]);

  // Tentukan apakah kolom numerik
  const isNumericCol = useCallback((key: string) => {
    const sample = data.slice(0, 5);
    return sample.every((r) => {
      const v = r[key];
      return v === null || v === undefined || v === "" || !isNaN(Number(v));
    }) && data.some((r) => typeof r[key] === "number" || !isNaN(Number(r[key] ?? "x")));
  }, [data]);

  // Filter baris: tabel utama selalu menampilkan semua kategori/indikator dalam 1 tabel
  const filtered = useMemo(() => {
    let rows =
      selectedPeriod && schema.periodKey
        ? data.filter((row) => String(row[schema.periodKey!] ?? "").trim() === selectedPeriod)
        : data;

    if (search.trim()) {
      const q = search.toLowerCase();
      rows = rows.filter((row) =>
        Object.values(row).some((v) =>
          String(v ?? "").toLowerCase().includes(q),
        ),
      );
    }
    return rows;
  }, [data, schema.periodKey, selectedPeriod, search]);

  // Urutkan baris
  const sortedAndFiltered = useMemo(() => {
    if (!sortColumn) return filtered;

    const isNum = isNumericCol(sortColumn);

    return [...filtered].sort((a, b) => {
      const valA = a[sortColumn];
      const valB = b[sortColumn];

      if (valA === null || valA === undefined || valA === "") return 1;
      if (valB === null || valB === undefined || valB === "") return -1;

      if (isNum) {
        const numA = Number(valA);
        const numB = Number(valB);
        if (!isNaN(numA) && !isNaN(numB)) {
          return sortDirection === "asc" ? numA - numB : numB - numA;
        }
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      return sortDirection === "asc"
        ? strA.localeCompare(strB, "id")
        : strB.localeCompare(strA, "id");
    });
  }, [filtered, sortColumn, sortDirection, isNumericCol]);

  const totalPages = Math.ceil(sortedAndFiltered.length / pageSize);
  const pageRows = sortedAndFiltered.slice((page - 1) * pageSize, page * pageSize);

  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(column);
      setSortDirection("asc");
    }
    setPage(1);
  };

  return (
    <section>
      <Card className="overflow-hidden border-[#d6ddeb] bg-white p-0 shadow-none">
        {/* Header */}
        <div className="border-b border-[#f0f2f5] bg-[linear-gradient(180deg,#f8faff_0%,#f3f7ff_100%)] px-5 py-4">
          <h3 className="m-0 text-base sm:text-lg font-semibold text-[#1e2f52] leading-snug">
            {title || "Dataset dalam Bentuk Tabel"}
          </h3>

          {/* Metadata Row */}
          {(organization || topic || lastUpdated) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5f7398]">
              {organization && (
                <span className="font-medium bg-[#eef3ff] px-2 py-0.5 rounded-md text-[#3b5fb2]">
                  {organization}
                </span>
              )}
              {topic && (
                <span className="font-medium bg-[#f6f5f3] px-2 py-0.5 rounded-md text-[#6c6564]">
                  {topic}
                </span>
              )}
              {lastUpdated && (
                <span>
                  Diperbarui: {new Date(lastUpdated).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
                </span>
              )}
            </div>
          )}

          <p className="m-0 mt-3 text-xs leading-relaxed text-[#6b7280]">
            Pratinjau data utama agar pengguna dapat membaca isi dataset tanpa harus mengunduh file. Klik judul kolom untuk mengurutkan data.
          </p>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-[#eef0f5] bg-[#fcfdfe] px-5 py-3">
          <div className="relative min-w-0 flex-1" style={{ minWidth: "180px" }}>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]"
              aria-hidden
            />
            <input
              id="dataset-table-search"
              type="text"
              aria-label="Cari data dalam tabel"
              placeholder="Cari data…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="h-8 w-full rounded-lg border border-[#d6ddeb] bg-white pl-8 pr-3 text-sm text-[#2f2a28] placeholder:text-[#6b7280] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
            />
          </div>
          <div className="ml-auto flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-[#6b7280]">
              <span>Tampilkan</span>
              <select
                aria-label="Jumlah baris per halaman"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="h-7 rounded-md border border-[#d6ddeb] bg-white px-2 text-xs font-medium text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none"
              >
                {[15, 25, 50, 100].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-[#94a3b8]">
              {filtered.length.toLocaleString("id-ID")} baris
            </span>
          </div>
        </div>

        {/* Tabel */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: `${Math.max(420, allColumns.length * 120)}px` }}>
            <thead>
              {headerLayout.hasGroups ? (
                <>
                  <tr>
                    {headerLayout.topRow.map((cell, idx) => {
                      const isStickyFirst = idx === 0;
                      if (cell.type === "group") {
                        return (
                          <th
                            key={cell.key}
                            colSpan={cell.colSpan}
                            rowSpan={cell.rowSpan}
                            className="border-b border-r border-[#dce4f2] last:border-r-0 bg-[#eaf1ff] px-4 py-2 text-center text-[11px] font-bold uppercase tracking-wider text-[#1e2f52]"
                          >
                            {cell.label}
                          </th>
                        );
                      }
                      const colKey = cell.column!.key;
                      const isNum = isNumericCol(colKey);
                      return (
                        <th
                          key={cell.key}
                          scope="col"
                          colSpan={cell.colSpan}
                          rowSpan={cell.rowSpan}
                          aria-sort={
                            sortColumn === colKey
                              ? sortDirection === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                          className={`group select-none border-b border-r border-[#dce4f2] last:border-r-0 bg-[#f5f8ff] p-0 text-xs font-semibold uppercase tracking-wider text-[#4b5d80] transition hover:bg-[#e6eeff] ${isNum ? "text-right" : "text-left"} ${isStickyFirst ? "sticky left-0 z-20 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""}`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSort(colKey)}
                            className={`flex w-full items-center gap-1.5 px-4 py-2.5 uppercase tracking-wider ${isNum ? "justify-end" : "justify-start"}`}
                          >
                            <span>{cell.label}</span>
                            {sortColumn === colKey ? (
                              sortDirection === "asc" ? (
                                <ArrowUp className="size-3.5 text-[#1f5fcb] shrink-0" />
                              ) : (
                                <ArrowDown className="size-3.5 text-[#1f5fcb] shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="size-3.5 text-[#64748b] opacity-40 group-hover:opacity-100 transition-opacity shrink-0" />
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                  <tr>
                    {headerLayout.bottomRow.map((subCol) => {
                      const colKey = subCol.key;
                      const isNum = isNumericCol(colKey);
                      return (
                        <th
                          key={`sub-${colKey}`}
                          scope="col"
                          aria-sort={
                            sortColumn === colKey
                              ? sortDirection === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                          className={`group select-none border-b border-r border-[#dce4f2] last:border-r-0 bg-[#f8faff] p-0 text-[11px] font-semibold uppercase tracking-wider text-[#4b5d80] transition hover:bg-[#e6eeff] ${isNum ? "text-right" : "text-left"}`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSort(colKey)}
                            className={`flex w-full items-center gap-1.5 px-4 py-2 uppercase tracking-wider ${isNum ? "justify-end" : "justify-start"}`}
                          >
                            <span>{subCol.label}</span>
                            {sortColumn === colKey ? (
                              sortDirection === "asc" ? (
                                <ArrowUp className="size-3.5 text-[#1f5fcb] shrink-0" />
                              ) : (
                                <ArrowDown className="size-3.5 text-[#1f5fcb] shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="size-3.5 text-[#64748b] opacity-40 group-hover:opacity-100 transition-opacity shrink-0" />
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </>
              ) : (
                <tr>
                  {allColumns.map((col, idx) => {
                    const isYearCol = isYearColumnKey(col, columnLabels.get(col) || col);
                    const isCompactTable = allColumns.length <= 2;
                    const alignRight = isNumericCol(col) && !isYearCol && !isCompactTable;
                    const compactWidthClass = isCompactTable && idx === 0 ? "w-36 sm:w-48" : "";
                    return (
                    <th
                      key={col}
                      scope="col"
                      aria-sort={
                        sortColumn === col
                          ? sortDirection === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                      className={`group select-none border-b border-[#e2e8f3] bg-[#f5f8ff] p-0 text-xs font-semibold uppercase tracking-wider text-[#4b5d80] transition hover:bg-[#e6eeff] ${compactWidthClass} ${alignRight ? "text-right" : "text-left"} ${idx === 0 ? "sticky left-0 z-20 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""}`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(col)}
                        className={`flex w-full items-center gap-1.5 px-4 py-2.5 uppercase tracking-wider ${alignRight ? "justify-end" : "justify-start"}`}
                      >
                        <span>{columnLabels.get(col) || formatMetricLabel(col)}</span>
                        {sortColumn === col ? (
                          sortDirection === "asc" ? (
                            <ArrowUp className="size-3.5 text-[#1f5fcb] shrink-0" />
                          ) : (
                            <ArrowDown className="size-3.5 text-[#1f5fcb] shrink-0" />
                          )
                        ) : (
                          <ArrowUpDown className="size-3.5 text-[#64748b] opacity-40 group-hover:opacity-100 transition-opacity shrink-0" />
                        )}
                      </button>
                    </th>
                    );
                  })}
                </tr>
              )}
            </thead>
            <tbody>
              {pageRows.length > 0 ? (
                pageRows.map((row, i) => (
                  <tr
                    key={i}
                    className={`transition-colors hover:bg-[#f5f8ff] ${i % 2 === 0 ? "bg-white" : "bg-[#fafbff]"}`}
                  >
                    {allColumns.map((col, colIdx) => {
                      const val = row[col];
                      const isNum = isNumericCol(col);
                      const colLabel = columnLabels.get(col) || col;
                      const isYearCol = isYearColumnKey(col, colLabel);
                      const numericVal = isNum ? parseNumericValue(val) : null;
                      const hasColDecimals =
                        isNum &&
                        !isYearCol &&
                        data.some((r) => {
                          const parsed = parseNumericValue(r[col]);
                          return parsed !== null && !Number.isInteger(parsed);
                        });
                      const display =
                        val === null || val === undefined || val === ""
                          ? "-"
                          : isYearCol && numericVal !== null
                          ? String(Math.round(numericVal))
                          : isNum && numericVal !== null
                          ? hasColDecimals
                            ? formatNumber(numericVal, 2)
                            : formatNumber(numericVal)
                          : String(val);
                      const isCompactTable = allColumns.length <= 2;
                      const alignRight = isNum && !isYearCol && !isCompactTable;
                      return (
                        <td
                          key={col}
                          className={`border-b border-[#eef0f5] px-4 py-2.5 ${isNum ? "tabular-nums" : ""} ${alignRight ? "text-right" : "text-left"} ${
                            colIdx === 0
                              ? `sticky left-0 z-10 font-medium text-[#1e2f52] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)] ${
                                  i % 2 === 0 ? "bg-white" : "bg-[#fafbff]"
                                }`
                              : "text-[#374151]"
                          }`}
                        >
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={allColumns.length}
                    className="px-4 py-10 text-center text-sm text-[#5f6773]"
                  >
                    {search
                      ? `Tidak ditemukan data dengan kata kunci "${search}".`
                      : "Data tabel belum tersedia."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Catatan kaki / Sumber data dari Excel */}
        {sourceNotes.length > 0 && (
          <div className="border-t border-[#eef0f5] bg-[#fafbff] px-5 py-2.5 text-xs text-[#64748b]">
            {sourceNotes.map((note, idx) => (
              <p key={idx} className="m-0 leading-relaxed">
                {note}
              </p>
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f0f2f5] bg-[#fcfdfe] px-5 py-2.5">
            <p className="m-0 text-xs text-[#5f6773]">
              Halaman {page} dari {totalPages} ({sortedAndFiltered.length} baris)
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="rounded-lg border border-[#d6ddeb] px-3 py-1.5 text-xs font-medium text-[#374151] disabled:opacity-40 hover:bg-[#f0f4ff]"
              >
                ‹ Sebelumnya
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="rounded-lg border border-[#d6ddeb] px-3 py-1.5 text-xs font-medium text-[#374151] disabled:opacity-40 hover:bg-[#f0f4ff]"
              >
                Berikutnya ›
              </button>
            </div>
          </div>
        )}

        {/* Footer note */}
        {totalPages <= 1 && (
          <div className="border-t border-[#f0f2f5] bg-[#fcfdfe] px-5 py-2.5">
            <p className="m-0 text-xs text-[#5f6773]">
              Data ditampilkan berdasarkan sumber dataset yang telah diverifikasi.
            </p>
          </div>
        )}
      </Card>
    </section>
  );
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface DatasetDetailClientProps {
  preview: DatasetPreview;
  slug?: string;
  title?: string;
  organization?: string;
  topic?: string;
  lastUpdated?: string;
}

// ─── Main Component ───────────────────────────────────────────────────────────

const KNOWN_YEAR_HEADER = /^(19|20)\d{2}$/;

/**
 * Jika parser sebelumnya salah menjadikan baris data pertama (mis. "Angkatan Kerja | 87987")
 * sebagai header kolom, pulihkan kembali ke baris data pertama dengan header "Kategori" & "Jumlah".
 */
function normalizeHeaderlessPreview(preview: DatasetPreview): DatasetPreview {
  const cols = preview.columns ?? [];
  if (cols.length !== 2) return preview;

  const firstLabel = cols[0].label.trim();
  const secondLabel = cols[1].label.trim();
  if (!firstLabel || !secondLabel) return preview;
  if (KNOWN_YEAR_HEADER.test(secondLabel)) return preview;

  const secondAsNumber = parseNumericValue(secondLabel);
  if (secondAsNumber === null) return preview;

  const secondKey = cols[1].key;
  const cleanMetricKey = "nilai_utama";

  const promotedRow = {
    area: firstLabel,
    total: secondAsNumber,
    values: { [cleanMetricKey]: secondAsNumber },
  };

  const remappedRows = preview.rows.map((row) => {
    const rawVal =
      row.values && secondKey in row.values
        ? row.values[secondKey]
        : row.total;
    const numericVal = parseNumericValue(rawVal) ?? row.total;
    return {
      area: row.area,
      total: numericVal,
      values: {
        [cleanMetricKey]: numericVal,
      },
    };
  });

  return {
    ...preview,
    columns: [
      { key: "area", label: "Kategori", isNumeric: false },
      { key: cleanMetricKey, label: "Jumlah", isNumeric: true },
    ],
    rows: [promotedRow, ...remappedRows],
  };
}

export function DatasetDetailClient({ 
  preview: rawPreview,
  slug,
  title,
  organization,
  topic,
  lastUpdated,
}: DatasetDetailClientProps) {
  const preview = useMemo(() => normalizeHeaderlessPreview(rawPreview), [rawPreview]);
  useEffect(() => {
    if (!slug) return;
    void fetch(`/api/datasets/${encodeURIComponent(slug)}/view`, {
      method: "POST",
    }).catch(() => {});
  }, [slug]);
  const { records: data, sourceNotes } = useMemo(
    () => splitDataAndSourceNotes(previewRowsToRecords(preview)),
    [preview],
  );
  const columnLabelRecord = useMemo(() => {
    const map: Record<string, string> = {};
    for (const col of preview.columns ?? []) {
      let mappedKey = col.key;
      if (mappedKey === "area") mappedKey = "wilayah";
      else if (mappedKey === "male") mappedKey = "laki_laki";
      else if (mappedKey === "female") mappedKey = "perempuan";
      map[mappedKey] = col.label;
    }
    return map;
  }, [preview.columns]);
  const schema = useMemo(
    () => detectDatasetSchema(data, columnLabelRecord),
    [data, columnLabelRecord],
  );
  const availableMetrics = useMemo(
    () => extractAvailableMetrics(data, schema),
    [data, schema],
  );
  const availablePeriods = useMemo(
    () => extractAvailablePeriods(data, schema),
    [data, schema],
  );

  const [selectedMetric, setSelectedMetric] = useState(
    availableMetrics[0] ?? "",
  );
  const [selectedPeriod, setSelectedPeriod] = useState(
    schema.hasRegion ? (availablePeriods[availablePeriods.length - 1] ?? "") : "",
  );
  const [selectedAggregation, setSelectedAggregation] = useState<
    "latest" | "sum" | "average" | "min" | "max"
  >("latest");

  const filteredData = useMemo(
    () =>
      getFilteredDataset(data, schema, {
        selectedMetric,
        selectedPeriod,
      }),
    [data, schema, selectedMetric, selectedPeriod],
  );

  // Agregasi per wilayah untuk peta
  const valuesByRegion = useMemo(() => {
    if (!selectedMetric || !schema.hasRegion) return new Map();
    const raw = aggregateByRegion(
      filteredData.length ? filteredData : data,
      schema,
      selectedMetric,
      selectedAggregation,
    );
    return new Map(
      [...raw.entries()].map(([k, v]) => [
        k,
        { value: v.value, regionName: v.regionName },
      ]),
    );
  }, [filteredData, data, schema, selectedMetric, selectedAggregation]);

  const hasData = data.length > 0;

  const hasSpatialCoverage = useMemo(() => {
    if (!schema.hasRegion || valuesByRegion.size === 0) {
      return false;
    }

    if (schema.regionCodeKey) {
      return true;
    }

    return [...valuesByRegion.values()].some((entry) =>
      isBulunganDistrictName(entry.regionName),
    );
  }, [schema, valuesByRegion]);

  if (!hasData) {
    return (
      <div className="rounded-2xl border border-dashed border-[#d6deed] bg-[#f8fafd] p-6 text-center text-sm text-[#9ca3af]">
        Dataset belum dapat diproses untuk pratinjau.
      </div>
    );
  }

  const showMetricFilter = availableMetrics.length > 1;
  const showPeriodFilter = availablePeriods.length > 0;
  const showAggFilter = availablePeriods.length > 1;

  const activeMetricColInfo = preview.columns?.find((c) => {
    let k = c.key;
    if (k === "area") k = "wilayah";
    else if (k === "male") k = "laki_laki";
    else if (k === "female") k = "perempuan";
    return k === selectedMetric;
  });
  const activeMetricLabel = activeMetricColInfo 
    ? cleanColumnLabel(activeMetricColInfo.label) 
    : formatMetricLabel(selectedMetric);

  const getContextualTitle = () => {
    if (!title) return activeMetricLabel;
    
    // Jika label berupa tahun (contoh: "2022")
    if (/^\d{4}$/.test(activeMetricLabel.trim())) {
      // Ganti range tahun seperti "2022-2025" dengan tahun yang aktif
      const titleWithYear = title.replace(/\d{4}\s*(?:-|s\.d\.?|s\/d|sampai|hingga)\s*\d{4}/gi, activeMetricLabel);
      if (titleWithYear !== title) return titleWithYear;
      
      const singleYearMatch = title.match(/(?:Tahun\s+)(\d{4})$/i);
      if (singleYearMatch) {
         return title.replace(/(?:Tahun\s+)(\d{4})$/i, `Tahun ${activeMetricLabel}`);
      }
      return `${title} (Tahun ${activeMetricLabel})`;
    }
    
    if (title.toLowerCase().includes(activeMetricLabel.toLowerCase())) {
       return title;
    }
    
    return `${title} — ${activeMetricLabel}`;
  };

  const contextualTitle = getContextualTitle();

  return (
    <div className="flex flex-col gap-4">
      {/* ── 1. Tabel ──────────────────────────────────────────── */}
      <DynamicTable
        data={data}
        schema={schema}
        selectedMetric={selectedMetric}
        selectedPeriod={selectedPeriod}
        columns={preview.columns}
        title={title}
        organization={organization}
        topic={topic}
        lastUpdated={lastUpdated}
        sourceNotes={sourceNotes}
      />

      {/* ── Global Controls ─────────────────────────────────── */}
      {(showMetricFilter || showPeriodFilter || showAggFilter) && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#d6ddeb] bg-[linear-gradient(180deg,#f8faff_0%,#f3f7ff_100%)] px-5 py-3">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5f7398]">
            <Filter className="size-3.5" />
            Filter
          </span>

          {showMetricFilter && (
            <div className="relative">
              <select
                id="dataset-metric-filter"
                aria-label="Pilih indikator data"
                value={selectedMetric}
                onChange={(e) => setSelectedMetric(e.target.value)}
                className="h-8 appearance-none rounded-lg border border-[#d6ddeb] bg-white pl-3 pr-7 text-sm text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              >
                {availableMetrics.map((m) => {
                  const colInfo = preview.columns?.find(c => c.key === m);
                  const label = colInfo ? cleanColumnLabel(colInfo.label) : formatMetricLabel(m);
                  return (
                    <option key={m} value={m}>
                      {label}
                    </option>
                  );
                })}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]" aria-hidden />
            </div>
          )}

          {showPeriodFilter && (
            <div className="relative">
              <select
                id="dataset-period-filter"
                aria-label="Pilih periode data"
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="h-8 appearance-none rounded-lg border border-[#d6ddeb] bg-white pl-3 pr-7 text-sm text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              >
                <option value="">Semua Periode</option>
                {availablePeriods.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]" aria-hidden />
            </div>
          )}

          {showAggFilter && (
            <div className="relative">
              <select
                id="dataset-aggregation-filter"
                aria-label="Pilih metode agregasi"
                value={selectedAggregation}
                onChange={(e) => setSelectedAggregation(e.target.value as typeof selectedAggregation)}
                className="h-8 appearance-none rounded-lg border border-[#d6ddeb] bg-white pl-3 pr-7 text-sm text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              >
                <option value="latest">Nilai Terbaru</option>
                <option value="sum">Total (Sum)</option>
                <option value="average">Rata-rata</option>
                <option value="min">Minimum</option>
                <option value="max">Maksimum</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]" aria-hidden />
            </div>
          )}
        </div>
      )}

      {/* ── 2. Eksplorasi ─────────────────────────────────────── */}
      <DatasetExploration
        data={data}
        schema={schema}
        selectedMetric={selectedMetric}
        metricLabel={activeMetricLabel}
        periodLabel={
          schema.periodKey
            ? cleanColumnLabel(columnLabelRecord[schema.periodKey] || formatMetricLabel(schema.periodKey))
            : undefined
        }
        contextualTitle={contextualTitle}
        selectedPeriod={selectedPeriod}
        filteredData={filteredData.length ? filteredData : data}
      />

      {/* ── 3. Peta Choropleth ────────────────────────────────── */}
      {hasSpatialCoverage ? (
        <Card className="overflow-hidden border-[#d6ddeb] bg-white p-0">
          <div className="border-b border-[#f0f2f5] bg-[linear-gradient(180deg,#f8faff_0%,#f3f7ff_100%)] px-5 py-4">
            <h3 className="m-0 text-base font-semibold text-[#1e2f52]">Visualisasi Geospasial</h3>
            <p className="m-0 mt-0.5 text-[13px] text-[#6b7280]">
              {contextualTitle || `Sebaran${selectedMetric ? ` ${activeMetricLabel}` : " data"}`} di seluruh kecamatan Kabupaten Bulungan.
            </p>
          </div>
          <div className="relative h-[460px] w-full sm:h-[500px]">
            <ChoroplethMap
              valuesByRegion={valuesByRegion}
              metricLabel={selectedMetric ? activeMetricLabel : undefined}
              periodLabel={selectedPeriod || undefined}
              className="h-full w-full"
            />
          </div>
          <div className="border-t border-[#f0f2f5] bg-[#fcfdfe] px-5 py-3">
            {(() => {
              const mapValues = [...valuesByRegion.values()]
                .map((d) => d.value)
                .filter((v) => isFinite(v));
              const hasValues = mapValues.length > 0;
              const mapMin = hasValues ? Math.min(...mapValues) : 0;
              const mapMax = hasValues ? Math.max(...mapValues) : 0;

              return (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="m-0 text-[11px] text-[#6b7280]">
                    Peta choropleth berbasis GeoJSON polygon asli batas kecamatan Kabupaten Bulungan.
                    <span className="ml-1 font-medium text-[#374151]">
                      Warna lebih gelap = nilai lebih tinggi. Klik wilayah untuk melihat detail.
                    </span>
                  </p>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-3 w-3 rounded-sm border border-[#cbd5e1] bg-[#e2e8f0]" />
                      <span className="text-[11px] text-[#6b7280]">Tidak ada data</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-medium text-[#475569]">
                        {hasValues ? formatNumber(mapMin) : "Rendah"}
                      </span>
                      <div className="flex h-3 w-24 overflow-hidden rounded-full border border-[#e2e8f3]">
                        <div className="flex-1 bg-[#dbeafe]" />
                        <div className="flex-1 bg-[#93c5fd]" />
                        <div className="flex-1 bg-[#3b82f6]" />
                        <div className="flex-1 bg-[#1d4ed8]" />
                        <div className="flex-1 bg-[#1e3a8a]" />
                      </div>
                      <span className="text-[11px] font-medium text-[#475569]">
                        {hasValues ? formatNumber(mapMax) : "Tinggi"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
