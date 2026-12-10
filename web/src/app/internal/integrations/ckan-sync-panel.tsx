"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, UploadCloud } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type {
  CkanConnectionStatus,
  CkanLocalSyncReport,
} from "@/lib/services/ckan-local-sync-service";

type LocalInventory = {
  organizations: number;
  datasets: number;
  news: number;
  infografis: number;
  books: number;
};

type CkanSyncPanelProps = {
  initialConnection: CkanConnectionStatus;
  initialInventory: LocalInventory;
  initialLastReport: CkanLocalSyncReport | null;
};

export function CkanSyncPanel({
  initialConnection,
  initialInventory,
  initialLastReport,
}: CkanSyncPanelProps) {
  const [connection, setConnection] = useState<CkanConnectionStatus>(initialConnection);
  const [inventory, setInventory] = useState<LocalInventory>(initialInventory);
  const [lastReport, setLastReport] = useState<CkanLocalSyncReport | null>(initialLastReport);
  const [isChecking, setIsChecking] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  async function handleRefreshStatus() {
    setIsChecking(true);
    setBannerMessage(null);
    try {
      const res = await fetch("/api/internal/integrations/sync-ckan", {
        method: "GET",
        cache: "no-store",
      });
      const json = await res.json();
      if (res.ok && json?.result) {
        setConnection(json.result.connection);
        setInventory(json.result.localInventory);
        if (json.result.lastReport) {
          setLastReport(json.result.lastReport);
        }
        setBannerMessage({
          tone: json.result.connection.reachable ? "success" : "warning",
          text: json.result.connection.reachable
            ? `Backend CKAN aktif (${json.result.connection.latencyMs ?? 0} ms).`
            : `Backend CKAN belum aktif (${json.result.connection.error ?? "offline"}). Mode fallback lokal tetap melayani seluruh data.`,
        });
      }
    } catch {
      setBannerMessage({
        tone: "error",
        text: "Gagal memeriksa status koneksi CKAN.",
      });
    } finally {
      setIsChecking(false);
    }
  }

  async function handleSyncNow() {
    setIsSyncing(true);
    setBannerMessage(null);
    try {
      const res = await fetch("/api/internal/integrations/sync-ckan", {
        method: "POST",
      });
      const json = await res.json();
      if (json?.result) {
        const report = json.result as CkanLocalSyncReport;
        setLastReport(report);
        setConnection(report.connection);
        if (report.ok) {
          setBannerMessage({
            tone: "success",
            text: "Seluruh data lokal (Organisasi, Dataset, Berita, Infografis, dan Buku Digital) berhasil disinkronkan ke CKAN.",
          });
        } else {
          setBannerMessage({
            tone: "warning",
            text:
              report.warnings[0] ||
              "Sinkronisasi selesai sebagian. Periksa detail atau pastikan server CKAN sudah menyala.",
          });
        }
      } else {
        setBannerMessage({
          tone: "error",
          text: json?.error || "Gagal menjalankan sinkronisasi ke CKAN.",
        });
      }
    } catch {
      setBannerMessage({
        tone: "error",
        text: "Terjadi gangguan jaringan saat menghubungi endpoint sinkronisasi.",
      });
    } finally {
      setIsSyncing(false);
    }
  }

  const categoryItems = [
    { key: "organizations" as const, label: "Organisasi / OPD", localCount: inventory.organizations },
    { key: "datasets" as const, label: "Dataset Sektoral", localCount: inventory.datasets },
    { key: "news" as const, label: "Berita", localCount: inventory.news },
    { key: "infografis" as const, label: "Infografis", localCount: inventory.infografis },
    { key: "books" as const, label: "Buku Digital & Publikasi", localCount: inventory.books },
  ];

  return (
    <Card className="p-5 shadow-sm border-[var(--color-border)] space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-[var(--color-text)]">
              Sinkronisasi Data Lokal ke CKAN
            </h2>
            {connection.reachable ? (
              <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="size-3 mr-1" />
                CKAN ON ({connection.latencyMs ?? 0} ms)
              </Badge>
            ) : (
              <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800">
                <AlertTriangle className="size-3 mr-1" />
                CKAN OFF — Mode Fallback Lokal Aktif
              </Badge>
            )}
          </div>
          <p className="text-xs text-[var(--color-muted)] mt-1">
            Seluruh data lokal disinkronkan secara otomatis ketika CKAN menyala, atau dapat dipicu manual kapan saja melalui tombol di samping.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefreshStatus}
            disabled={isChecking || isSyncing}
            className="gap-1.5"
          >
            <RefreshCw className={`size-3.5 ${isChecking ? "animate-spin" : ""}`} />
            Cek Koneksi CKAN
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleSyncNow}
            disabled={isSyncing}
            className="gap-1.5 bg-[var(--color-primary)] hover:bg-[#8f1717] text-white"
          >
            <UploadCloud className={`size-3.5 ${isSyncing ? "animate-bounce" : ""}`} />
            {isSyncing ? "Menyinkronkan..." : "Sinkronkan ke CKAN Sekarang"}
          </Button>
        </div>
      </div>

      {bannerMessage ? (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${
            bannerMessage.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : bannerMessage.tone === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {bannerMessage.text}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {categoryItems.map((cat) => {
          const stats = lastReport?.categories[cat.key];
          return (
            <div
              key={cat.key}
              className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)]/40 p-3.5"
            >
              <p className="text-xs font-medium text-[var(--color-muted)]">{cat.label}</p>
              <p className="mt-1 text-xl font-extrabold text-[var(--color-text)]">
                {cat.localCount}
                <span className="ml-1 text-xs font-normal text-[var(--color-muted)]">item lokal</span>
              </p>
              {stats ? (
                <p className="mt-1.5 text-[11px] text-[var(--color-muted)]">
                  +{stats.created} baru · {stats.updated} update · {stats.skipped} siap
                  {stats.errors > 0 ? ` · ${stats.errors} gagal` : ""}
                </p>
              ) : (
                <p className="mt-1.5 text-[11px] text-[var(--color-muted)]">
                  Siap disinkronkan ke CKAN
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
