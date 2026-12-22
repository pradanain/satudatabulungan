"use client";

import { useState, useMemo } from "react";
import { Search, Filter, ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { formatCompactNumber } from "@/lib/utils/formatters";
import { buildGroupedHeaderLayout } from "@/lib/utils/table-header-groups";
import type { DatasetPreview, DatasetPreviewColumn } from "@/lib/types/dataset";

interface DatasetTablePreviewProps {
  preview: DatasetPreview;
  years?: number[];
}

export function DatasetTablePreview({ preview, years = [] }: DatasetTablePreviewProps) {
  const [search, setSearch] = useState("");
  const [selectedYear, setSelectedYear] = useState<number | "all">("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const dynamicColumns = preview.columns ?? [];
  const fallbackColumns: DatasetPreviewColumn[] = [
    { key: "area", label: "Wilayah", isNumeric: false },
    { key: "male", label: "Laki-laki", isNumeric: true },
    { key: "female", label: "Perempuan", isNumeric: true },
    { key: "total", label: "Total", isNumeric: true },
  ];
  const tableColumns = dynamicColumns.length > 0 ? dynamicColumns : fallbackColumns;
  const headerLayout = useMemo(() => buildGroupedHeaderLayout(tableColumns), [tableColumns]);

  function readCellValue(
    row: (typeof preview.rows)[number],
    key: string,
  ): number | string | undefined {
    if (key === "area") return row.area;
    if (key === "total") return row.total;
    if (key === "male") return row.male;
    if (key === "female") return row.female;
    return row.values?.[key];
  }

  function renderCellValue(
    row: (typeof preview.rows)[number],
    column: DatasetPreviewColumn,
  ): string {
    const value = readCellValue(row, column.key);
    if (typeof value === "number") return formatCompactNumber(value);
    if (value === null || value === undefined || value === "") return "-";
    return `${value}`;
  }

  const hasMultipleYears = years.length > 1;

  const filteredRows = useMemo(() => {
    let rows = preview.rows;

    // Year filter: filter rows based on year if present in area name or values
    if (hasMultipleYears && selectedYear !== "all") {
      rows = rows.filter((row) => {
        const areaStr = `${row.area} ${JSON.stringify(row.values ?? {})}`;
        return areaStr.includes(String(selectedYear));
      });
    }

    // Search filter across all columns
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter((row) => {
        if (row.area.toLowerCase().includes(q)) return true;
        if (row.values) {
          return Object.values(row.values).some((v) => String(v ?? "").toLowerCase().includes(q));
        }
        return false;
      });
    }

    return rows;
  }, [preview.rows, search, selectedYear, hasMultipleYears]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedRows = filteredRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const totalRow = filteredRows.reduce(
    (acc, row) => {
      acc.total += row.total;
      if (typeof row.male === "number") acc.male += row.male;
      if (typeof row.female === "number") acc.female += row.female;
      return acc;
    },
    { total: 0, male: 0, female: 0 },
  );

  const hasMale = preview.rows.some((r) => typeof r.male === "number");
  const hasFemale = preview.rows.some((r) => typeof r.female === "number");

  return (
    <section>
      <Card className="overflow-hidden border-[#d6ddeb] bg-white p-0">
        {/* Header */}
        <div className="border-b border-[#f0f2f5] bg-[linear-gradient(180deg,#f8faff_0%,#f3f7ff_100%)] px-5 py-4">
          <h3 className="m-0 font-semibold text-[#1e2f52] text-base">
            Dataset dalam Bentuk Tabel
          </h3>
          <p className="m-0 mt-0.5 text-[13px] text-[#6b7280]">
            Pratinjau data lengkap dalam format tabel yang mudah dibaca.
          </p>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-[#eef0f5] bg-[#fcfdfe] px-5 py-3">
          {/* Search */}
          <div className="relative min-w-0 flex-1" style={{ minWidth: "180px" }}>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]"
              aria-hidden
            />
            <input
              id="dataset-table-search"
              type="text"
              placeholder="Cari data di seluruh kolom…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="h-8 w-full rounded-lg border border-[#d6ddeb] bg-white pl-8 pr-3 text-sm text-[#2f2a28] placeholder:text-[#b0b7c3] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
            />
          </div>

          {/* Year filter */}
          {hasMultipleYears && (
            <div className="relative">
              <Filter
                className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]"
                aria-hidden
              />
              <select
                id="dataset-table-year-filter"
                value={selectedYear === "all" ? "all" : String(selectedYear)}
                onChange={(e) =>
                  setSelectedYear(e.target.value === "all" ? "all" : Number(e.target.value))
                }
                className="h-8 appearance-none rounded-lg border border-[#d6ddeb] bg-white pl-8 pr-7 text-sm text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none focus:ring-2 focus:ring-[#4b7fe0]/15"
              >
                <option value="all">Semua Tahun</option>
                {years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-[#94a3b8]"
                aria-hidden
              />
            </div>
          )}

          <div className="ml-auto flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-[#6b7280]">
              <span>Baris</span>
              <select
                aria-label="Jumlah baris per halaman"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="h-7 rounded-md border border-[#d6ddeb] bg-white px-2 text-xs font-medium text-[#2f2a28] focus:border-[#4b7fe0] focus:outline-none"
              >
                {[25, 50, 100].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-[#94a3b8]">
              {filteredRows.length.toLocaleString("id-ID")} baris
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: `${Math.max(420, tableColumns.length * 120)}px` }}>
            <thead>
              {headerLayout.hasGroups ? (
                <>
                  <tr>
                    {headerLayout.topRow.map((cell, idx) => (
                      <th
                        key={cell.key}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        className={`border-b border-r border-[#dce4f2] last:border-r-0 px-4 py-2 text-xs font-semibold uppercase tracking-wider ${
                          cell.type === "group"
                            ? "bg-[#eaf1ff] text-center text-[#1e2f52]"
                            : `bg-[#f5f8ff] text-[#5f7398] ${cell.column?.isNumeric ? "text-right" : "text-left"}`
                        } ${idx === 0 ? "sticky left-0 z-20 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""}`}
                      >
                        {cell.label}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {headerLayout.bottomRow.map((col) => (
                      <th
                        key={`sub-${col.key}`}
                        className={`border-b border-r border-[#dce4f2] last:border-r-0 bg-[#f8faff] px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#5f7398] ${col.isNumeric ? "text-right" : "text-left"}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </>
              ) : (
                <tr>
                  {tableColumns.map((col, idx) => (
                    <th
                      key={col.key}
                      className={`border-b border-[#e2e8f3] bg-[#f5f8ff] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[#5f7398] ${col.isNumeric ? "text-right" : "text-left"} ${idx === 0 ? "sticky left-0 z-20 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""}`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              )}
            </thead>
            <tbody>
              {paginatedRows.length > 0 ? (
                <>
                  {paginatedRows.map((row, i) => (
                    <tr
                      key={`${row.area}-${i}`}
                      className={`transition-colors hover:bg-[#f5f8ff] ${i % 2 === 0 ? "bg-white" : "bg-[#fafbff]"}`}
                    >
                      {tableColumns.map((col, colIdx) => (
                        <td
                          key={`${row.area}-${i}-${col.key}`}
                          className={`border-b border-[#eef0f5] px-4 py-2.5 ${col.isNumeric ? "text-right tabular-nums" : "text-left"} ${
                            colIdx === 0
                              ? `sticky left-0 z-10 font-medium text-[#213255] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)] ${
                                  i % 2 === 0 ? "bg-white" : "bg-[#fafbff]"
                                }`
                              : col.key === "total"
                              ? "font-semibold text-[#1e2f52]"
                              : "text-[#374151]"
                          }`}
                        >
                          {renderCellValue(row, col)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {/* Total row */}
                  {filteredRows.length > 1 && currentPage === totalPages && (
                    <tr className="bg-[#eef3ff]">
                      {tableColumns.map((col, colIdx) => {
                        let content = "";
                        if (col.key === "area") content = "Total";
                        else if (col.key === "total") content = formatCompactNumber(totalRow.total);
                        else if (col.key === "male" && hasMale)
                          content = formatCompactNumber(totalRow.male);
                        else if (col.key === "female" && hasFemale)
                          content = formatCompactNumber(totalRow.female);
                        else content = "-";
                        return (
                          <td
                            key={`total-${col.key}`}
                            className={`border-t-2 border-[#d6ddeb] px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-[#1e2f52] ${col.isNumeric ? "text-right tabular-nums" : "text-left"} ${
                              colIdx === 0 ? "sticky left-0 z-10 bg-[#eef3ff] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : ""
                            }`}
                          >
                            {content}
                          </td>
                        );
                      })}
                    </tr>
                  )}
                </>
              ) : (
                <tr>
                  <td
                    colSpan={tableColumns.length}
                    className="px-4 py-10 text-center text-sm text-[#9ca3af]"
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

        {/* Pagination & Footer */}
        {totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-[#f0f2f5] bg-[#fcfdfe] px-5 py-2.5">
            <p className="m-0 text-[11px] text-[#9ca3af]">
              Halaman {currentPage} dari {totalPages} ({filteredRows.length.toLocaleString("id-ID")} baris)
            </p>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="rounded-lg border border-[#d6ddeb] px-3 py-1 text-xs font-medium text-[#374151] disabled:opacity-40 hover:bg-[#f0f4ff]"
              >
                ‹ Prev
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="rounded-lg border border-[#d6ddeb] px-3 py-1 text-xs font-medium text-[#374151] disabled:opacity-40 hover:bg-[#f0f4ff]"
              >
                Next ›
              </button>
            </div>
          </div>
        ) : (
          <div className="border-t border-[#f0f2f5] bg-[#fcfdfe] px-5 py-2.5">
            <p className="m-0 text-[11px] text-[#9ca3af]">
              Data ditampilkan berdasarkan sumber dataset yang telah diverifikasi.
            </p>
          </div>
        )}
      </Card>
    </section>
  );
}
