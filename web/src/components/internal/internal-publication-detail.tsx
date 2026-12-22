"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InternalStatusBadge } from "@/components/internal/internal-status-badge";
import { getStatusLabel } from "@/lib/types/workflow";
import { formatIndonesianDate } from "@/lib/utils/formatters";
import { hasPermission } from "@/lib/utils/internal-auth";
import { cn } from "@/lib/utils/cn";
import {
  AlertTriangle,
  ArrowLeft,
  Building,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  Edit,
  ExternalLink,
  FileText,
  Send,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import type { InternalPublication, InternalSession, ContentType } from "@/lib/types/internal";
import { ConfirmationDialog } from "@/components/portal/confirmation-dialog";
import { ToastNotification } from "@/components/ui/toast-popup";

const typeLabelMap: Record<ContentType, string> = {
  news: "Berita",
  digital_publication: "Buku Digital",
  infographic: "Infografis",
  regulation: "Regulasi",
  technical_guide: "Petunjuk Teknis",
};

const publicHrefMap: Record<ContentType, string> = {
  news: "/publikasi-berita",
  digital_publication: "/publikasi-buku-digital",
  infographic: "/publikasi/infografis",
  regulation: "/publikasi-regulasi",
  technical_guide: "/publikasi-petunjuk-teknis",
};

const PUB_STEPS = [
  { key: "Draft", label: "Draft" },
  { key: "Submitted", label: "Submitted" },
  { key: "Published", label: "Dipublikasikan" },
] as const;

const PUB_APPROVAL_CHECKLIST = [
  "Judul, deskripsi, tahun, dan OPD penerbit sudah lengkap dan sesuai.",
  "Berkas PDF / gambar dapat dibuka dan tampil dengan jelas.",
  "Konten layak tayang untuk masyarakat umum di portal publik.",
];

const PUB_REJECT_NOTES = [
  "Perbaiki judul atau ringkasan deskripsi publikasi.",
  "Berkas PDF/gambar tidak terbaca atau perlu diganti.",
  "Sesuaikan tahun terbit dan sumber OPD.",
];

function normalizeOrg(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

interface PublicationDetailProps {
  publication: InternalPublication;
  session: InternalSession;
  backHref: string;
  backLabel: string;
  editHref: string;
}

export function InternalPublicationDetail({
  publication: pub,
  session,
  backHref,
  backLabel,
  editHref,
}: PublicationDetailProps) {
  const router = useRouter();
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [decisionModal, setDecisionModal] = useState<"approve" | "reject" | null>(null);
  const [checkedItems, setCheckedItems] = useState<boolean[]>(() => PUB_APPROVAL_CHECKLIST.map(() => false));
  const [reviewNote, setReviewNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const canManageAll = hasPermission(session, "content.manage_all");
  const sessionOrgNorm = normalizeOrg(session.organizationName || "");
  const pubOrgNorm = normalizeOrg(pub.organizationName || "");
  const isOwner =
    pub.organizationId === session.organizationId ||
    pub.createdByUserId === session.userId ||
    pub.createdByUserId === session.username ||
    Boolean(
      sessionOrgNorm &&
        pubOrgNorm &&
        (pubOrgNorm.includes(sessionOrgNorm) || sessionOrgNorm.includes(pubOrgNorm))
    );

  const canEdit =
    canManageAll ||
    (hasPermission(session, "content.edit_own_draft") &&
      isOwner &&
      ["Draft", "Need Revision"].includes(pub.status));

  const canSubmit = isOwner && ["Draft", "Need Revision"].includes(pub.status);
  const canApprove = canManageAll && ["Submitted", "Approved"].includes(pub.status);
  const canReject = canManageAll && pub.status === "Submitted";

  function openDecision(mode: "approve" | "reject") {
    setDecisionModal(mode);
    setCheckedItems(PUB_APPROVAL_CHECKLIST.map(() => false));
    setReviewNote("");
    setFormError(null);
  }

  async function handleTransition(action: string) {
    setIsTransitioning(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await fetch(`/api/internal/publications/${pub.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal mengubah status.");
      }
      setSuccessMessage(
        action === "publish"
          ? "Publikasi berhasil disetujui dan ditayangkan ke portal publik."
          : action === "revise"
            ? "Publikasi dikembalikan ke Operator OPD dengan status Perlu Revisi."
            : data.message || "Status berhasil diubah."
      );
      setDecisionModal(null);
      setConfirmSubmit(false);
      router.refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setIsTransitioning(false);
    }
  }

  async function submitDecision() {
    if (decisionModal === "approve") {
      if (!checkedItems.every(Boolean)) {
        setFormError("Mohon centang seluruh checklist verifikasi sebelum melakukan Approve.");
        return;
      }
      await handleTransition("publish");
      return;
    }

    if (decisionModal === "reject") {
      if (!reviewNote.trim()) {
        setFormError("Mohon tulis alasan penolakan / catatan perbaikan untuk Operator OPD.");
        return;
      }
      await handleTransition("revise");
    }
  }

  const currentIdx = pub.status === "Draft" ? 0 : pub.status === "Published" ? 2 : 1;

  const guidance = (() => {
    if (pub.status === "Published") {
      return {
        tone: "border-emerald-200 bg-emerald-50/60",
        titleTone: "text-emerald-900",
        title: "Dipublikasikan",
        description: `${typeLabelMap[pub.type] || "Publikasi"} ini telah disetujui Walidata dan dapat diakses langsung oleh masyarakat.`,
      };
    }
    if (pub.status === "Need Revision") {
      return {
        tone: "border-amber-200 bg-amber-50/70",
        titleTone: "text-amber-900",
        title: "Perlu Revisi",
        description:
          session.role === "produsen"
            ? "Walidata mengembalikan publikasi ini untuk diperbaiki. Silakan perbarui dokumen atau informasi, lalu ajukan ulang."
            : `Publikasi dikembalikan ke ${pub.organizationName} untuk direvisi.`,
      };
    }
    if (pub.status === "Submitted" || pub.status === "Approved") {
      return {
        tone: "border-blue-200 bg-blue-50/60",
        titleTone: "text-blue-900",
        title: "Submitted — Menunggu Approval Walidata",
        description:
          session.role === "produsen"
            ? "Publikasi sudah dikirim ke Walidata DKIP. Status akan diperbarui setelah proses pemeriksaan selesai."
            : `Diajukan oleh ${pub.organizationName}. Tinjau dokumen PDF atau pratinjau di bawah, lalu pilih Approve untuk menerbitkan atau Reject untuk mengembalikan ke OPD.`,
      };
    }
    return {
      tone: "border-slate-200 bg-slate-50/70",
      titleTone: "text-slate-900",
      title: "Draft",
      description:
        session.role === "produsen"
          ? "Periksa kelengkapan judul, deskripsi, dan berkas PDF Anda, lalu klik Ajukan ke Walidata."
          : `Publikasi ini masih berstatus draft milik ${pub.organizationName}.`,
    };
  })();

  const publicHref = publicHrefMap[pub.type] || "/publikasi";

  return (
    <>
      <ToastNotification message={errorMessage} type="error" onClose={() => setErrorMessage(null)} />
      <ToastNotification message={successMessage} type="success" onClose={() => setSuccessMessage(null)} />

      {/* Back button */}
      <div className="flex items-center gap-3 mb-4">
        <Button asChild variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-gray-900">
          <Link href={backHref}>
            <ArrowLeft className="w-5 h-5" />
          </Link>
        </Button>
        <span className="text-sm font-medium text-gray-500">{backLabel}</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-5">
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-gray-900">{pub.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{typeLabelMap[pub.type] || pub.type}</Badge>
            <InternalStatusBadge status={pub.status} />
          </div>
          <p className="text-sm text-gray-500">
            Dikelola oleh {pub.organizationName} • Dibuat pada {formatIndonesianDate(pub.createdAt)}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {canEdit && (
            <Button asChild variant="outline" className="gap-2 rounded-full">
              <Link href={editHref}>
                <Edit className="w-4 h-4" />
                Edit Konten
              </Link>
            </Button>
          )}
          {pub.status === "Published" && (
            <Button asChild variant="secondary" className="gap-2 rounded-full">
              <Link href={publicHref} target="_blank">
                <ExternalLink className="w-4 h-4" />
                Lihat di Halaman Publik
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Clean 3-Step Workflow Stepper + Approval Banner */}
      <Card className={cn("overflow-hidden border shadow-sm mb-6", guidance.tone)}>
        <div className="bg-white/90 px-5 py-3.5 border-b border-slate-200/70">
          <div className="flex items-center justify-between gap-2 overflow-x-auto">
            {PUB_STEPS.map((step, i) => {
              const isRejectedAtStep = pub.status === "Need Revision" && i === 1;
              const isCompleted = i < currentIdx || pub.status === "Published";
              const isCurrent = i === currentIdx && pub.status !== "Published";
              return (
                <div key={step.key} className="flex items-center gap-2 flex-1 min-w-[110px]">
                  <div
                    className={cn(
                      "flex items-center justify-center w-6 h-6 rounded-full shrink-0 text-[11px] font-bold transition-colors",
                      isRejectedAtStep
                        ? "bg-amber-500 text-white ring-2 ring-amber-200 ring-offset-1"
                        : isCompleted
                          ? "bg-emerald-500 text-white"
                          : isCurrent
                            ? "bg-[var(--color-primary)] text-white ring-2 ring-[var(--color-primary)]/25 ring-offset-1"
                            : "bg-slate-200 text-slate-500"
                    )}
                  >
                    {isRejectedAtStep ? (
                      <RotateCcw className="w-3.5 h-3.5" />
                    ) : isCompleted ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      i + 1
                    )}
                  </div>
                  <span
                    className={cn(
                      "text-xs font-semibold whitespace-nowrap",
                      isRejectedAtStep
                        ? "text-amber-800"
                        : isCompleted
                          ? "text-emerald-700"
                          : isCurrent
                            ? "text-slate-900"
                            : "text-slate-400"
                    )}
                  >
                    {isRejectedAtStep ? "Perlu Revisi" : step.label}
                  </span>
                  {i < PUB_STEPS.length - 1 && (
                    <div
                      className={cn(
                        "flex-1 h-0.5 mx-1.5 rounded-full min-w-[24px]",
                        isCompleted ? "bg-emerald-400" : "bg-slate-200"
                      )}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <h3 className={cn("text-sm font-bold", guidance.titleTone)}>{guidance.title}</h3>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">{guidance.description}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canSubmit && (
              <Button
                className="gap-2 rounded-full h-9 px-4 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                onClick={() => setConfirmSubmit(true)}
                disabled={isTransitioning}
              >
                <Send className="w-3.5 h-3.5" />
                {pub.status === "Need Revision" ? "Ajukan Ulang ke Walidata" : "Ajukan ke Walidata"}
              </Button>
            )}
            {canApprove && (
              <Button
                className="gap-1.5 rounded-full h-9 px-5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm cursor-pointer"
                onClick={() => openDecision("approve")}
                disabled={isTransitioning}
              >
                <Check className="w-4 h-4" />
                Approve
              </Button>
            )}
            {canReject && (
              <Button
                variant="outline"
                className="gap-1.5 rounded-full h-9 px-5 text-xs font-semibold bg-red-50 border-red-300 text-red-700 hover:bg-red-100 cursor-pointer"
                onClick={() => openDecision("reject")}
                disabled={isTransitioning}
              >
                <XCircle className="w-4 h-4" />
                Reject
              </Button>
            )}
            {pub.status === "Published" && (
              <Button
                asChild
                variant="outline"
                className="gap-1.5 rounded-full h-9 px-4 text-xs font-semibold border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50"
              >
                <Link href={publicHref} target="_blank">
                  <ExternalLink className="w-3.5 h-3.5" />
                  Buka Halaman Publik
                </Link>
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card className="border-[var(--color-border)] shadow-sm overflow-hidden">
            <CardContent className="p-6 space-y-6">
              {pub.description && (
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider">Deskripsi</h3>
                  <p className="text-gray-700 leading-relaxed text-sm whitespace-pre-wrap">{pub.description}</p>
                </div>
              )}

              {pub.type === "news" && pub.content && (
                <div className="space-y-2 border-t pt-4 border-gray-100">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-3">Isi Berita</h3>
                  <div className="text-gray-800 leading-relaxed text-sm whitespace-pre-wrap">{pub.content}</div>
                </div>
              )}

              {pub.type === "digital_publication" && pub.fileUrl && (
                <div className="space-y-3 border-t pt-4 border-gray-100">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-2">Pratinjau Dokumen PDF</h3>
                  <div className="flex flex-col rounded-xl border border-gray-200 overflow-hidden">
                    <div className="flex items-center justify-between bg-gray-50 p-3 border-b border-gray-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-5 h-5 text-red-500 shrink-0" />
                        <span className="text-sm font-medium truncate max-w-[200px] sm:max-w-md">{pub.fileUrl.split("/").pop()}</span>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button asChild size="sm" variant="outline" className="gap-1.5 h-8">
                          <a href={pub.fileUrl} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="w-3.5 h-3.5" /> Buka PDF
                          </a>
                        </Button>
                        <Button asChild size="sm" className="gap-1.5 h-8 bg-[#9b1c20] text-white hover:bg-[#7f171a]">
                          <a href={pub.fileUrl} download>
                            <Download className="w-3.5 h-3.5" /> Unduh
                          </a>
                        </Button>
                      </div>
                    </div>
                    <div className="h-[550px] w-full bg-gray-100">
                      <object data={pub.fileUrl} type="application/pdf" className="w-full h-full">
                        <div className="flex flex-col items-center justify-center h-full p-8 text-center text-sm text-gray-500 space-y-4">
                          <FileText className="w-16 h-16 text-gray-400" />
                          <p className="font-semibold text-gray-800">Pratinjau PDF tidak tersedia di browser ini. Gunakan tombol Buka PDF atau Unduh di atas.</p>
                        </div>
                      </object>
                    </div>
                  </div>
                </div>
              )}

              {(pub.type === "infographic" || pub.imageUrl) && pub.imageUrl && (
                <div className="space-y-3 border-t pt-4 border-gray-100">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-2">
                    {pub.type === "infographic" ? "Gambar Infografis" : "Gambar / Thumbnail"}
                  </h3>
                  <div className="flex justify-center bg-gray-50 rounded-xl border border-gray-200 p-4 overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pub.imageUrl}
                      alt={pub.title}
                      className={`max-h-[500px] rounded-lg shadow-sm ${
                        pub.type === "infographic" ? "object-contain w-full" : "object-cover"
                      }`}
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="border-[var(--color-border)] shadow-sm">
            <CardContent className="p-6 space-y-6">
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider border-b pb-2">Informasi Metadata</h3>
              <div className="space-y-4">
                <div className="flex gap-3">
                  <Building className="w-5 h-5 text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-500 font-semibold">Organisasi / OPD</p>
                    <p className="text-sm font-medium text-gray-800">{pub.organizationName}</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Calendar className="w-5 h-5 text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-500 font-semibold">
                      {pub.type === "news" ? "Tanggal Berita" : "Tahun Publikasi"}
                    </p>
                    <p className="text-sm font-medium text-gray-800">{pub.year || "Tidak ditentukan"}</p>
                  </div>
                </div>
              </div>
              <div className="border-t pt-4 space-y-2 text-xs text-gray-500">
                <p>Status: <strong className="text-gray-700">{getStatusLabel(pub.status)}</strong></p>
                <p>Terakhir diperbarui: <strong className="text-gray-700">{formatIndonesianDate(pub.updatedAt)}</strong></p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Approve / Reject Modal with Verification Checklist */}
      {decisionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100 bg-slate-50/70">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {decisionModal === "approve"
                    ? "Konfirmasi Approve"
                    : "Konfirmasi Reject"}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {decisionModal === "approve"
                    ? `Konfirmasi checklist di bawah sebelum menayangkan "${pub.title}" ke portal publik.`
                    : `Konten "${pub.title}" akan dikembalikan ke ${pub.organizationName} dengan status Perlu Revisi.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isTransitioning && setDecisionModal(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {decisionModal === "approve" && (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 block">
                    Checklist Verifikasi Wajib
                  </span>
                  {PUB_APPROVAL_CHECKLIST.map((item, idx) => (
                    <label
                      key={item}
                      className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={checkedItems[idx]}
                        onChange={(e) => {
                          const next = [...checkedItems];
                          next[idx] = e.target.checked;
                          setCheckedItems(next);
                          if (formError) setFormError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-emerald-600 cursor-pointer"
                      />
                      <span className="leading-snug">{item}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {decisionModal === "reject" ? "Alasan Reject / Revisi" : "Catatan Verifikasi"}{" "}
                  {decisionModal === "reject" ? <span className="text-red-500">*</span> : "(Opsional)"}
                </label>
                <textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => {
                    setReviewNote(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={
                    decisionModal === "reject"
                      ? "Jelaskan bagian yang perlu diperbaiki oleh Operator OPD..."
                      : "Catatan verifikasi tambahan (opsional)..."
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/15"
                />
              </div>

              {decisionModal === "reject" && (
                <div className="space-y-2">
                  <span className="text-[11px] font-semibold text-slate-500">Pilih alasan cepat:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {PUB_REJECT_NOTES.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          setReviewNote((prev) => (prev ? `${prev}\n- ${chip}` : chip));
                          setFormError(null);
                        }}
                        className="rounded-full border border-red-200 bg-red-50/70 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 transition-colors cursor-pointer"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {formError && (
                <p className="text-xs font-medium text-red-600 flex items-center gap-1.5">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  {formError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <Button
                type="button"
                variant="outline"
                disabled={isTransitioning}
                onClick={() => setDecisionModal(null)}
                className="rounded-full px-4 h-9 text-xs font-semibold cursor-pointer"
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={isTransitioning}
                onClick={submitDecision}
                className={cn(
                  "rounded-full px-5 h-9 text-xs font-semibold text-white cursor-pointer",
                  decisionModal === "approve"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-red-600 hover:bg-red-700"
                )}
              >
                {isTransitioning
                  ? "Memproses..."
                  : decisionModal === "approve"
                    ? "Ya, Approve"
                    : "Ya, Reject"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmationDialog
        open={confirmSubmit}
        onOpenChange={setConfirmSubmit}
        title="Ajukan ke Walidata?"
        description="Konten ini akan diajukan untuk diperiksa dan diverifikasi oleh Walidata DKIP sebelum ditayangkan."
        confirmLabel="Ya, Ajukan"
        cancelLabel="Batal"
        onConfirm={() => handleTransition("submit")}
      />
    </>
  );
}
