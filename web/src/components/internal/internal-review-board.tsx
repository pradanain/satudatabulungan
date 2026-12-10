"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Database,
  FileCheck2,
  ImageIcon,
  Newspaper,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InternalStatusBadge } from "@/components/internal/internal-status-badge";
import type { DatasetStatus } from "@/lib/types/dataset";
import type { DatasetNote, InternalRole } from "@/lib/types/internal";
import { formatIndonesianDate } from "@/lib/utils/formatters";
import { cn } from "@/lib/utils/cn";
import { ClientDataTable, type ColumnDef } from "@/components/internal/client-data-table";

export type ApprovalItemKind = "dataset" | "digital_publication" | "news" | "infographic";

export type ApprovalQueueItem = {
  id: string;
  slug: string;
  kind: ApprovalItemKind;
  href: string;
  title: string;
  organization: string;
  status: DatasetStatus;
  lastUpdated: string;
  resourceCount: number;
  notes?: DatasetNote[];
};

type InternalReviewBoardProps = {
  items: ApprovalQueueItem[];
  role: InternalRole;
};

const KIND_META: Record<
  ApprovalItemKind,
  { label: string; badgeClass: string; icon: typeof Database }
> = {
  dataset: {
    label: "Dataset",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    icon: Database,
  },
  digital_publication: {
    label: "Buku Digital",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    icon: BookOpen,
  },
  news: {
    label: "Berita",
    badgeClass: "bg-teal-50 text-teal-700 border-teal-200",
    icon: Newspaper,
  },
  infographic: {
    label: "Infografis",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
    icon: ImageIcon,
  },
};

const getTabsForRole = (role: InternalRole) => {
  const baseTabs = [
    { id: "pending", label: "Submitted", statuses: ["Submitted", "Under Review", "Approved"] },
    { id: "need-revision", label: "Perlu Revisi", statuses: ["Need Revision"] },
    { id: "published", label: "Dipublikasikan", statuses: ["Published"] },
    { id: "semua", label: "Semua", statuses: [] as string[] },
  ];

  if (role === "produsen") {
    return [
      { id: "semua", label: "Semua", statuses: [] as string[] },
      { id: "draft", label: "Draft", statuses: ["Draft"] },
      { id: "pending", label: "Submitted", statuses: ["Submitted", "Under Review", "Approved"] },
      { id: "need-revision", label: "Perlu Revisi", statuses: ["Need Revision"] },
      { id: "published", label: "Dipublikasikan", statuses: ["Published"] },
    ];
  }

  return baseTabs;
};

export function InternalReviewBoard({ items, role }: InternalReviewBoardProps) {
  const TABS = useMemo(() => getTabsForRole(role), [role]);
  const [activeTab, setActiveTab] = useState<string>(role === "produsen" ? "semua" : "pending");
  const [activeKind, setActiveKind] = useState<"all" | ApprovalItemKind>("all");

  const kindFiltered = useMemo(() => {
    if (activeKind === "all") return items;
    return items.filter((item) => item.kind === activeKind);
  }, [items, activeKind]);

  const counts = useMemo(() => {
    const pending = kindFiltered.filter(
      (i) => i.status === "Submitted" || i.status === "Under Review" || i.status === "Approved"
    ).length;
    const needRevision = kindFiltered.filter((i) => i.status === "Need Revision").length;
    const published = kindFiltered.filter((i) => i.status === "Published").length;
    return { pending, needRevision, published, total: kindFiltered.length };
  }, [kindFiltered]);

  const kindCounts = useMemo(() => {
    return {
      all: items.length,
      dataset: items.filter((i) => i.kind === "dataset").length,
      digital_publication: items.filter((i) => i.kind === "digital_publication").length,
      news: items.filter((i) => i.kind === "news").length,
      infographic: items.filter((i) => i.kind === "infographic").length,
    };
  }, [items]);

  const activeTabDef = TABS.find((t) => t.id === activeTab) || TABS[0];

  const filteredItems = useMemo(() => {
    return kindFiltered.filter((item) => {
      if (activeTabDef.statuses.length > 0 && !activeTabDef.statuses.includes(item.status)) {
        return false;
      }
      return true;
    });
  }, [kindFiltered, activeTabDef]);

  const columns: ColumnDef<ApprovalQueueItem>[] = [
    {
      key: "kind",
      header: "Jenis",
      render: (item) => {
        const meta = KIND_META[item.kind];
        const Icon = meta.icon;
        return (
          <Badge
            variant="outline"
            className={cn("inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 whitespace-nowrap", meta.badgeClass)}
          >
            <Icon className="size-3" />
            {meta.label}
          </Badge>
        );
      },
    },
    {
      key: "title",
      header: "Judul Konten / Dataset",
      render: (item) => (
        <div className="min-w-[260px] py-1">
          <Link
            href={item.href}
            className="font-bold text-[var(--color-text)] hover:text-[var(--color-primary)] text-left hover:underline transition-all block leading-snug"
          >
            {item.title}
          </Link>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">{item.organization}</p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (item) => (
        <div className="whitespace-nowrap">
          <InternalStatusBadge status={item.status} />
        </div>
      ),
    },
    {
      key: "resourceCount",
      header: "Berkas",
      render: (item) => (
        <div className="whitespace-nowrap text-xs font-semibold text-slate-600">
          {item.resourceCount > 0 ? `${item.resourceCount} File` : "-"}
        </div>
      ),
    },
    {
      key: "lastUpdated",
      header: "Diperbarui",
      render: (item) => (
        <div className="whitespace-nowrap text-xs text-[var(--color-muted)] font-medium">
          {formatIndonesianDate(item.lastUpdated)}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Aksi",
      sortable: false,
      className: "text-right",
      render: (item) => {
        const isActionableByReviewer =
          role !== "produsen" &&
          (item.status === "Submitted" || item.status === "Under Review" || item.status === "Approved");
        const isActionableByProdusen =
          role === "produsen" && (item.status === "Draft" || item.status === "Need Revision");

        if (isActionableByReviewer) {
          return (
            <Button
              asChild
              size="sm"
              className="h-8 rounded-full px-3.5 text-xs font-semibold bg-[var(--color-primary)] hover:bg-[#8f1717] text-white shadow-sm gap-1.5"
            >
              <Link href={item.href}>
                Periksa
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          );
        }

        if (isActionableByProdusen) {
          return (
            <Button
              asChild
              size="sm"
              className="h-8 rounded-full px-3.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm gap-1.5"
            >
              <Link href={item.href}>
                Lanjutkan
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          );
        }

        return (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-8 rounded-full px-3.5 text-xs font-semibold text-slate-600 hover:text-[var(--color-primary)] hover:border-[var(--color-primary)] gap-1.5"
          >
            <Link href={item.href}>
              Lihat Detail
              <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        );
      },
    },
  ];

  const kpiCards = [
    {
      id: "pending",
      label: "Submitted",
      value: counts.pending,
      icon: Clock,
      accent: "text-blue-700 bg-blue-50 border-blue-200",
      iconBg: "bg-blue-100 text-blue-700",
    },
    {
      id: "need-revision",
      label: "Perlu Revisi",
      value: counts.needRevision,
      icon: RotateCcw,
      accent: "text-amber-700 bg-amber-50 border-amber-200",
      iconBg: "bg-amber-100 text-amber-700",
    },
    {
      id: "published",
      label: "Dipublikasikan",
      value: counts.published,
      icon: CheckCircle2,
      accent: "text-emerald-700 bg-emerald-50 border-emerald-200",
      iconBg: "bg-emerald-100 text-emerald-700",
    },
    {
      id: "semua",
      label: "Total Data",
      value: counts.total,
      icon: FileCheck2,
      accent: "text-slate-700 bg-slate-50 border-slate-200",
      iconBg: "bg-slate-100 text-slate-700",
    },
  ];

  const kindOptions: { id: "all" | ApprovalItemKind; label: string; count: number }[] = [
    { id: "all", label: "Semua Jenis", count: kindCounts.all },
    { id: "dataset", label: "Dataset", count: kindCounts.dataset },
    { id: "digital_publication", label: "Buku Digital", count: kindCounts.digital_publication },
    { id: "news", label: "Berita", count: kindCounts.news },
    { id: "infographic", label: "Infografis", count: kindCounts.infographic },
  ];

  return (
    <div className="grid gap-5">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const isSelected = activeTab === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setActiveTab(card.id)}
              className={cn(
                "text-left rounded-2xl border p-4 transition-all bg-white hover:shadow-md cursor-pointer",
                isSelected
                  ? "border-[var(--color-primary)] ring-2 ring-[var(--color-primary)]/15 shadow-sm"
                  : "border-[var(--color-border)]"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--color-muted)]">{card.label}</span>
                <span className={cn("flex h-8 w-8 items-center justify-center rounded-xl", card.iconBg)}>
                  <Icon className="size-4" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold text-[var(--color-text)]">{card.value}</p>
            </button>
          );
        })}
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {kindOptions.map((opt) => {
          const isActive = activeKind === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setActiveKind(opt.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold border transition-all cursor-pointer",
                isActive
                  ? "bg-[var(--color-primary)] text-white border-[var(--color-primary)] shadow-sm"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
              )}
            >
              <span>{opt.label}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                  isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                )}
              >
                {opt.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Status Tabs + Table */}
      <Card className="shadow-sm border-[var(--color-border)] overflow-hidden bg-white">
        <div className="flex border-b border-[var(--color-border)] overflow-x-auto hide-scrollbar px-2 bg-slate-50/50">
          {TABS.map((tab) => {
            const tabCount =
              tab.statuses.length === 0
                ? kindFiltered.length
                : kindFiltered.filter((i) => tab.statuses.includes(i.status)).length;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer",
                  isActive
                    ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                    : "border-transparent text-[var(--color-muted)] hover:text-[var(--color-text)]"
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    isActive
                      ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
                      : "bg-slate-200/70 text-slate-600"
                  )}
                >
                  {tabCount}
                </span>
              </button>
            );
          })}
        </div>

        <ClientDataTable
          data={filteredItems}
          columns={columns}
          searchable={true}
          searchFn={(item, query) =>
            item.title.toLowerCase().includes(query.toLowerCase()) ||
            item.organization.toLowerCase().includes(query.toLowerCase()) ||
            KIND_META[item.kind].label.toLowerCase().includes(query.toLowerCase())
          }
          emptyMessage="Tidak ada item pada filter ini."
        />
      </Card>
    </div>
  );
}
