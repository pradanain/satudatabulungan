"use client";

import { useState } from "react";
import { Check, CircleOff, Copy, Download, ExternalLink } from "lucide-react";
import type { DatasetFormat, DatasetResource } from "@/lib/types/dataset";
import { formatIndonesianDate } from "@/lib/utils/formatters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast-popup";
import { ConfirmationDialog } from "@/components/portal/confirmation-dialog";
import { SectionHeading } from "@/components/portal/section-heading";
import { hasUsableResourceUrl } from "@/lib/utils/resource-links";

interface ResourceListProps {
  resources: DatasetResource[];
}

function getFormatBadgeClass(format: DatasetFormat): string {
  if (format === "CSV") return "border-[#b9dec5] bg-[#edf9f1] text-[#1f7a48]";
  if (format === "XLSX") return "border-[#bde0cf] bg-[#ecfbf3] text-[#176b46]";
  if (format === "PDF") return "border-[#f0c7c7] bg-[#fff1f1] text-[#ad2b2b]";
  if (format === "API") return "border-[#c6d0f1] bg-[#eff3ff] text-[#3f57a8]";
  if (format === "JSON") return "border-[#ead9ba] bg-[#fff8ea] text-[#9a6a1a]";
  return "border-[#c8d2e7] bg-[#f2f6ff] text-[#3d5f96]";
}

function isApiResource(resource: DatasetResource): boolean {
  return resource.format === "API";
}

function isDownloadableResource(resource: DatasetResource): boolean {
  return resource.format === "CSV" || resource.format === "XLSX" || resource.format === "PDF" || resource.format === "JSON";
}

export function ResourceList({ resources }: ResourceListProps) {
  const [copiedResourceId, setCopiedResourceId] = useState<string | null>(null);
  const [pendingDownload, setPendingDownload] = useState<DatasetResource | null>(null);
  const { toast } = useToast();

  // Sembunyikan resource akses API internal pada detail dataset untuk sementara
  const visibleResources = resources.filter((resource) => resource.format !== "API");

  if (visibleResources.length === 0) {
    return null;
  }

  async function copyApiLink(resource: DatasetResource) {
    if (!hasUsableResourceUrl(resource.url)) {
      toast.warning("Tautan API belum tersedia untuk berkas ini.");
      return;
    }

    try {
      await navigator.clipboard.writeText(resource.url);
      setCopiedResourceId(resource.id);
      toast.success("Tautan API berhasil disalin ke papan klip.");
      window.setTimeout(() => setCopiedResourceId((current) => (current === resource.id ? null : current)), 1800);
    } catch {
      setCopiedResourceId(null);
      toast.error("Gagal menyalin tautan API ke papan klip.");
    }
  }

  function handleConfirmDownload() {
    if (!pendingDownload) return;
    const resource = pendingDownload;
    setPendingDownload(null);

    const downloadUrl = `/api/resources/download?url=${encodeURIComponent(resource.url)}&name=${encodeURIComponent(resource.name)}`;
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = resource.name;
    document.body.appendChild(link);
    link.click();
    link.remove();

    toast.success(`Mulai mengunduh "${resource.name}" (${resource.format}).`);
  }

  return (
    <section>
      <Card className="overflow-hidden border-[#d5dceb] bg-[linear-gradient(180deg,#ffffff_0%,#f9fbff_100%)] p-5 sm:p-6">
        <SectionHeading
          title="Dataset"
          description="Dataset yang tersedia dalam berbagai format untuk diunduh atau digunakan." 
          titleClassName="text-2xl sm:text-3xl"
          descriptionClassName="text-sm sm:text-base"
        />

        <div className="mt-5 grid gap-3">
          {visibleResources.map((resource) => {
            const isApi = isApiResource(resource);
            const isDownloadable = isDownloadableResource(resource);
            const isCopied = copiedResourceId === resource.id;
            const hasUrl = hasUsableResourceUrl(resource.url);

            return (
              <article
                key={resource.id}
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-[#d7ddeb] bg-white p-3.5 sm:p-4 shadow-[0_8px_20px_rgba(36,52,82,0.05)]"
              >
                <div className="flex min-w-0 items-center gap-3 w-full sm:w-auto">
                  <Badge
                    variant="outline"
                    className={`min-w-15.5 shrink-0 justify-center px-2 py-1 text-xs font-semibold ${getFormatBadgeClass(resource.format)}`}
                  >
                    {resource.format}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <h3 className="m-0 text-base font-semibold text-(--color-text) break-words">{resource.name}</h3>
                    <p className="m-0 mt-1 text-sm text-(--color-muted) break-words">{resource.description}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-sm text-[#605a58] sm:ml-auto w-full sm:w-auto justify-between sm:justify-end border-t border-[#f0f2f5] pt-3 sm:border-0 sm:pt-0">
                  <div className="flex flex-wrap gap-2">
                    {resource.lastUpdated ? (
                      <span className="rounded-full border border-[#dde5f1] bg-[#f8fbff] px-2.5 py-1 text-xs font-medium">
                        {formatIndonesianDate(resource.lastUpdated)}
                      </span>
                    ) : null}
                    <span className="rounded-full border border-[#dde5f1] bg-[#f8fbff] px-2.5 py-1 text-xs font-medium">
                      {resource.sizeLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {hasUrl && isApi ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-9 w-9 rounded-lg p-0"
                        title={isCopied ? "Link API tersalin" : "Salin link API"}
                        aria-label={isCopied ? "Link API tersalin" : "Salin link API"}
                        onClick={() => {
                          void copyApiLink(resource);
                        }}
                      >
                        {isCopied ? <Check className="size-4" /> : <Copy className="size-4" />}
                      </Button>
                    ) : null}

                    {hasUrl && isDownloadable ? (
                      <Button
                        type="button"
                        size="sm"
                        className="h-9 gap-1.5 rounded-lg bg-[#9b1c20] px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#7f171a]"
                        title="Unduh berkas"
                        aria-label={`Unduh berkas ${resource.name}`}
                        onClick={() => setPendingDownload(resource)}
                      >
                        <Download className="size-3.5" />
                        <span>Unduh</span>
                      </Button>
                    ) : null}

                    {hasUrl && !isApi && !isDownloadable ? (
                      <Button asChild variant="secondary" size="sm" className="h-9 w-9 rounded-lg p-0">
                        <a
                          href={resource.url}
                          target="_blank"
                          rel="noreferrer"
                          title="Buka tautan"
                          aria-label="Buka tautan"
                          onClick={() => toast.info(`Membuka tautan "${resource.name}" di tab baru.`)}
                        >
                          <ExternalLink className="size-4" />
                        </a>
                      </Button>
                    ) : null}

                    {!hasUrl ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-9 w-9 rounded-lg p-0"
                        title="Tautan belum tersedia"
                        aria-label="Tautan belum tersedia"
                        disabled
                      >
                        <CircleOff className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </Card>

      <ConfirmationDialog
        open={pendingDownload !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDownload(null);
        }}
        variant="info"
        icon={<Download className="size-7" />}
        title="Konfirmasi Unduh Berkas"
        description={
          pendingDownload ? (
            <>
              Anda akan mengunduh berkas{" "}
              <span className="font-semibold text-[#2d2826]">{pendingDownload.name}</span>{" "}
              ({pendingDownload.format} &bull; {pendingDownload.sizeLabel}). Lanjutkan pengunduhan?
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Unduh Sekarang"
        cancelLabel="Batal"
        onConfirm={handleConfirmDownload}
      />
    </section>
  );
}
