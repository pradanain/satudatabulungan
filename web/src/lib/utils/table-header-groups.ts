import type { DatasetPreviewColumn } from "@/lib/types/dataset";

export interface TopHeaderCell {
  type: "group" | "standalone";
  label: string;
  colSpan: number;
  rowSpan: number;
  column?: DatasetPreviewColumn;
  key: string;
}

export interface GroupedHeaderLayout {
  hasGroups: boolean;
  topRow: TopHeaderCell[];
  bottomRow: DatasetPreviewColumn[];
}

/**
 * Membangun layout 2 baris <thead> dari daftar kolom yang memiliki atribut `group`.
 * Kolom berurutan dengan `group` sama akan digabung dengan `colSpan`.
 * Kolom tanpa `group` akan menggunakan `rowSpan = 2`.
 */
export function buildGroupedHeaderLayout(columns: ReadonlyArray<DatasetPreviewColumn>): GroupedHeaderLayout {
  const hasGroups = columns.some((c) => Boolean(c.group && c.group.trim()));
  if (!hasGroups) {
    return {
      hasGroups: false,
      topRow: columns.map((col) => ({
        type: "standalone",
        label: col.label,
        colSpan: 1,
        rowSpan: 1,
        column: col,
        key: col.key,
      })),
      bottomRow: [],
    };
  }

  const topRow: TopHeaderCell[] = [];
  const bottomRow: DatasetPreviewColumn[] = [];

  let i = 0;
  while (i < columns.length) {
    const col = columns[i];
    const groupName = col.group?.trim();
    if (!groupName) {
      topRow.push({
        type: "standalone",
        label: col.label,
        colSpan: 1,
        rowSpan: 2,
        column: col,
        key: col.key,
      });
      i += 1;
      continue;
    }

    let span = 1;
    while (i + span < columns.length && columns[i + span].group?.trim() === groupName) {
      span += 1;
    }

    topRow.push({
      type: "group",
      label: groupName,
      colSpan: span,
      rowSpan: 1,
      key: `group-${i}-${groupName}`,
    });

    for (let j = 0; j < span; j++) {
      bottomRow.push(columns[i + j]);
    }
    i += span;
  }

  return {
    hasGroups: true,
    topRow,
    bottomRow,
  };
}
