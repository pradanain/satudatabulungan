"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ExternalLink,
  Globe,
  RotateCcw,
  Send,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmationDialog } from "@/components/portal/confirmation-dialog";
import { ToastNotification } from "@/components/ui/toast-popup";
import { getNextStatuses, getStatusLabel } from "@/lib/types/workflow";
import type { DatasetStatus } from "@/lib/types/dataset";
import type { InternalPermission, InternalRole, InternalSession, InternalDataset } from "@/lib/types/internal";
import { hasPermission } from "@/lib/utils/internal-auth";
import { cn } from "@/lib/utils/cn";

type InternalWorkflowActionsProps = {
  dataset: InternalDataset;
  session: InternalSession;
  variant?: "card" | "inline" | "banner";
};

type DecisionMode =
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "single"; toStatus: DatasetStatus };

const APPROVAL_CHECKLIST = [
  "Metadata dataset (judul, deskripsi, topik, periode) sudah lengkap dan sesuai.",
  "Berkas data (Excel/CSV/PDF) dapat dibuka dan struktur kolomnya valid.",
  "Data layak dipublikasikan dan tidak memuat informasi sensitif/rahasia.",
];

const QUICK_REJECT_NOTES = [
  "Lengkapi deskripsi metadata dan tags dataset.",
  "Perbaiki format atau struktur kolom pada berkas Excel/CSV.",
  "Sesuaikan periode data dan sumber OPD yang tercantum.",
  "Tambahkan berkas data utama yang dapat diunduh publik.",
];

const WORKFLOW_STEPS = [
  { key: "Draft", label: "Draft" },
  { key: "Submitted", label: "Submitted" },
  { key: "Published", label: "Dipublikasikan" },
] as const;

function getTransitionPermission(to: DatasetStatus): InternalPermission | null {
  switch (to) {
    case "Submitted": return "dataset.submit";
    case "Under Review": return "dataset.review";
    case "Need Revision": return "dataset.request_revision";
    case "Approved": return "dataset.approve";
    case "Published": return "dataset.publish";
    case "Archived": return "dataset.archive";
    default: return null;
  }
}

function isTransitionVisible(role: InternalRole, to: DatasetStatus): boolean {
  const perm = getTransitionPermission(to);
  if (!perm) return false;
  return hasPermission(role, perm);
}

function getActionLabel(from: DatasetStatus, to: DatasetStatus): string {
  if (from === "Need Revision" && to === "Submitted") return "Ajukan Ulang ke Walidata";
  if (from === "Archived" && to === "Published") return "Pulihkan Publikasi";
  if (to === "Submitted") return "Ajukan ke Walidata";
  if (to === "Archived") return "Arsipkan";
  return getStatusLabel(to);
}

function getStepIndex(status: DatasetStatus): number {
  if (status === "Draft") return 0;
  if (status === "Published" || status === "Archived") return 2;
  return 1; // Submitted, Under Review, Need Revision, Approved
}

function getBannerGuidance(status: DatasetStatus, role: InternalRole, orgName: string) {
  if (status === "Published") {
    return {
      tone: "emerald" as const,
      title: "Dipublikasikan",
      description: "Dataset ini telah disetujui Walidata dan tayang di katalog publik Satu Data Bulungan.",
    };
  }
  if (status === "Need Revision") {
    return {
      tone: "amber" as const,
      title: "Perlu Revisi",
      description:
        role === "produsen"
          ? "Walidata mengembalikan dataset ini untuk diperbaiki. Silakan perbarui data atau metadata lalu ajukan ulang."
          : `Dataset dikembalikan ke ${orgName} untuk diperbaiki sebelum diajukan kembali.`,
    };
  }
  if (status === "Submitted" || status === "Under Review" || status === "Approved") {
    return {
      tone: "blue" as const,
      title: "Submitted — Menunggu Approval Walidata",
      description:
        role === "produsen"
          ? "Dataset telah dikirim ke Walidata DKIP. Status akan diperbarui setelah proses pemeriksaan selesai."
          : `Diajukan oleh ${orgName}. Periksa metadata dan berkas di bawah, lalu pilih Approve untuk menerbitkan atau Reject untuk mengembalikan ke OPD.`,
    };
  }
  if (status === "Archived") {
    return {
      tone: "slate" as const,
      title: "Diarsipkan",
      description: "Dataset ini sedang tidak tayang di katalog publik dan tersimpan di arsip.",
    };
  }
  return {
    tone: "slate" as const,
    title: "Draft",
    description:
      role === "produsen"
        ? "Pastikan metadata dan berkas Excel/CSV sudah lengkap, kemudian klik Ajukan ke Walidata."
        : `Dataset ini masih berstatus draft milik ${orgName} dan belum diajukan untuk approval.`,
  };
}

export function InternalWorkflowActions({
  dataset,
  session,
  variant = "card",
}: InternalWorkflowActionsProps) {
  const router = useRouter();
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [decisionMode, setDecisionMode] = useState<DecisionMode | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [checkedItems, setCheckedItems] = useState<boolean[]>(() => APPROVAL_CHECKLIST.map(() => false));
  const [formError, setFormError] = useState<string | null>(null);

  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const canDeletePermanent = hasPermission(session, "dataset.delete_permanent");
  const canDeleteDraft = hasPermission(session, "dataset.delete_draft_own_opd");
  const isOwnOrg = dataset.organizationId === session.organizationId || session.role === "walidata";
  const showDeleteButton = canDeletePermanent || (canDeleteDraft && dataset.status === "Draft" && isOwnOrg);

  const isPendingReview =
    dataset.status === "Submitted" ||
    dataset.status === "Under Review" ||
    dataset.status === "Approved";

  const canApprove =
    isPendingReview &&
    hasPermission(session.role, "dataset.approve") &&
    hasPermission(session.role, "dataset.publish");

  const canReject =
    (dataset.status === "Submitted" || dataset.status === "Under Review") &&
    hasPermission(session.role, "dataset.request_revision");

  async function postSingleTransition(
    fromStatus: DatasetStatus,
    toStatus: DatasetStatus,
    note?: string
  ) {
    const response = await fetch("/api/internal/workflow/transition", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: dataset.slug,
        fromStatus,
        toStatus,
        reviewNote: note,
      }),
    });
    const data = (await response.json()) as { success?: boolean; error?: string };
    if (!response.ok || !data.success) {
      throw new Error(data.error ?? `Transisi ke ${getStatusLabel(toStatus)} gagal diproses.`);
    }
  }

  function openDecision(mode: DecisionMode) {
    setDecisionMode(mode);
    setReviewNote("");
    setCheckedItems(APPROVAL_CHECKLIST.map(() => false));
    setFormError(null);
  }

  async function executeDecision() {
    if (!decisionMode) return;

    if (decisionMode.kind === "approve") {
      if (!checkedItems.every(Boolean)) {
        setFormError("Mohon centang seluruh checklist verifikasi sebelum melakukan Approve.");
        return;
      }
    }

    if (decisionMode.kind === "reject" && !reviewNote.trim()) {
      setFormError("Mohon tulis alasan penolakan / catatan perbaikan agar Operator OPD dapat menindaklanjuti.");
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setFormError(null);

    const customNote = reviewNote.trim();

    try {
      if (decisionMode.kind === "approve") {
        let current = dataset.status;
        if (current === "Submitted") {
          await postSingleTransition("Submitted", "Under Review", "Walidata memeriksa dataset.");
          current = "Under Review";
        }
        if (current === "Under Review") {
          await postSingleTransition(
            "Under Review",
            "Approved",
            customNote || "Lolos checklist verifikasi Walidata."
          );
          current = "Approved";
        }
        if (current === "Approved") {
          await postSingleTransition(
            "Approved",
            "Published",
            customNote || "Disetujui Walidata dan dipublikasikan ke portal publik."
          );
        }
        setSuccessMessage("Dataset berhasil disetujui dan dipublikasikan ke portal publik.");
      } else if (decisionMode.kind === "reject") {
        let current = dataset.status;
        if (current === "Submitted") {
          await postSingleTransition("Submitted", "Under Review", "Walidata memeriksa dataset.");
          current = "Under Review";
        }
        await postSingleTransition(current, "Need Revision", customNote);
        setSuccessMessage("Dataset dikembalikan ke Operator OPD dengan status Perlu Revisi.");
      } else {
        const nextStatus = decisionMode.toStatus;
        const defaultNote =
          nextStatus === "Submitted"
            ? "Dataset diajukan ke Walidata untuk verifikasi."
            : nextStatus === "Archived"
              ? "Dataset diarsipkan oleh Walidata."
              : nextStatus === "Published"
                ? "Dataset dipulihkan ke portal publik."
                : undefined;
        await postSingleTransition(dataset.status, nextStatus, customNote || defaultNote);
        setSuccessMessage(`Dataset berhasil dipindahkan ke status ${getStatusLabel(nextStatus)}.`);
      }

      setDecisionMode(null);
      setReviewNote("");
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Gagal memperbarui workflow.");
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/internal/datasets/${dataset.slug}`, {
        method: "DELETE",
      });
      const data = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !data.success) {
        throw new Error(data.error ?? "Gagal menghapus dataset.");
      }
      router.push("/internal/datasets");
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Gagal menghapus dataset.");
      setIsDeleting(false);
    }
  }

  // Only show non-review transitions (Submit, Archive, Restore) as extra buttons
  const otherStatuses = getNextStatuses(dataset.status).filter((nextStatus) => {
    if (!isTransitionVisible(session.role, nextStatus)) return false;
    if (isPendingReview && ["Under Review", "Approved", "Published", "Need Revision"].includes(nextStatus)) {
      return false;
    }
    return true;
  });

  const modalConfig = (() => {
    if (!decisionMode) return null;
    if (decisionMode.kind === "approve") {
      return {
        title: "Konfirmasi Approve",
        description: `Konfirmasi checklist di bawah sebelum menayangkan "${dataset.title}" ke portal publik.`,
        confirmLabel: "Ya, Approve",
        confirmClass: "bg-emerald-600 hover:bg-emerald-700 text-white",
        showChecklist: true,
        requireNote: false,
        showQuickNotes: false,
        placeholder: "Catatan persetujuan tambahan (opsional)...",
      };
    }
    if (decisionMode.kind === "reject") {
      return {
        title: "Konfirmasi Reject",
        description: `Dataset "${dataset.title}" akan dikembalikan ke ${dataset.organization} dengan status Perlu Revisi.`,
        confirmLabel: "Ya, Reject",
        confirmClass: "bg-red-600 hover:bg-red-700 text-white",
        showChecklist: false,
        requireNote: true,
        showQuickNotes: true,
        placeholder: "Jelaskan bagian metadata atau berkas yang perlu diperbaiki...",
      };
    }
    const target = decisionMode.toStatus;
    return {
      title: `${getActionLabel(dataset.status, target)}?`,
      description: `Status dataset akan diubah menjadi "${getStatusLabel(target)}".`,
      confirmLabel: `Ya, ${getActionLabel(dataset.status, target)}`,
      confirmClass: "bg-[var(--color-primary)] hover:bg-[#8f1717] text-white",
      showChecklist: false,
      requireNote: false,
      showQuickNotes: false,
      placeholder: "Tambahkan catatan (opsional)...",
    };
  })();

  const actionButtons = (
    <div className={cn("flex gap-2.5", variant === "card" ? "flex-col" : "flex-row flex-wrap items-center")}>
      {canApprove && (
        <Button
          type="button"
          disabled={isProcessing}
          onClick={() => openDecision({ kind: "approve" })}
          className={cn(
            "font-semibold shadow-sm gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer",
            variant === "card" ? "w-full h-10 rounded-xl text-xs" : "h-9 px-5 rounded-full text-xs"
          )}
        >
          <Check className="size-4" />
          Approve
        </Button>
      )}

      {canReject && (
        <Button
          type="button"
          variant="outline"
          disabled={isProcessing}
          onClick={() => openDecision({ kind: "reject" })}
          className={cn(
            "font-semibold gap-1.5 bg-red-50 text-red-700 hover:bg-red-100 border-red-300 cursor-pointer",
            variant === "card" ? "w-full h-10 rounded-xl text-xs" : "h-9 px-5 rounded-full text-xs"
          )}
        >
          <XCircle className="size-4" />
          Reject
        </Button>
      )}

      {otherStatuses.map((nextStatus) => {
        const isSubmit = nextStatus === "Submitted";
        const isArchive = nextStatus === "Archived";
        const isPublish = nextStatus === "Published";
        const label = getActionLabel(dataset.status, nextStatus);
        const Icon = isSubmit ? Send : isArchive ? Archive : Globe;

        return (
          <Button
            key={nextStatus}
            type="button"
            variant={isArchive ? "outline" : "default"}
            disabled={isProcessing}
            onClick={() => openDecision({ kind: "single", toStatus: nextStatus })}
            className={cn(
              "font-semibold gap-1.5 transition-all cursor-pointer",
              variant === "card" ? "w-full h-10 rounded-xl text-xs" : "h-9 px-4 rounded-full text-xs",
              isArchive
                ? "bg-white text-slate-600 hover:bg-slate-50 border-slate-300"
                : isPublish
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                  : "bg-[var(--color-primary)] hover:bg-[#8f1717] text-white shadow-sm"
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </Button>
        );
      })}

      {variant === "banner" && dataset.status === "Published" && (
        <Button
          asChild
          variant="outline"
          className="h-9 px-4 rounded-full text-xs font-semibold gap-1.5 border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50"
        >
          <Link href={`/dataset/${dataset.slug}`} target="_blank">
            <ExternalLink className="size-3.5" />
            Buka Halaman Publik
          </Link>
        </Button>
      )}

      {showDeleteButton && variant !== "banner" && (
        <Button
          type="button"
          className={cn(
            "font-semibold transition-all border bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 border-red-200 cursor-pointer",
            variant === "card" ? "w-full text-xs h-10 rounded-xl" : "w-auto px-4 h-9 rounded-full text-xs"
          )}
          variant="outline"
          disabled={isDeleting}
          onClick={() => setShowConfirmDelete(true)}
        >
          <Trash2 className="size-3.5 mr-1 shrink-0" />
          {isDeleting ? "Menghapus..." : "Hapus Dataset"}
        </Button>
      )}
    </div>
  );

  const modals = (
    <>
      <ToastNotification message={errorMessage} type="error" onClose={() => setErrorMessage(null)} />
      <ToastNotification message={successMessage} type="success" onClose={() => setSuccessMessage(null)} />

      {decisionMode && modalConfig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100 bg-slate-50/70">
              <div>
                <h3 className="text-base font-bold text-slate-900">{modalConfig.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{modalConfig.description}</p>
              </div>
              <button
                type="button"
                onClick={() => !isProcessing && setDecisionMode(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                aria-label="Tutup"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {modalConfig.showChecklist && (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 block">
                    Checklist Verifikasi Wajib
                  </span>
                  {APPROVAL_CHECKLIST.map((item, idx) => (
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
                  {modalConfig.requireNote ? "Alasan Reject / Revisi" : "Catatan Verifikasi"}{" "}
                  {modalConfig.requireNote ? <span className="text-red-500">*</span> : "(Opsional)"}
                </label>
                <textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => {
                    setReviewNote(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={modalConfig.placeholder}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/15"
                />
              </div>

              {modalConfig.showQuickNotes && (
                <div className="space-y-2">
                  <span className="text-[11px] font-semibold text-slate-500">Pilih alasan cepat:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_REJECT_NOTES.map((chip) => (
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
                disabled={isProcessing}
                onClick={() => setDecisionMode(null)}
                className="rounded-full px-4 h-9 text-xs font-semibold cursor-pointer"
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={isProcessing}
                onClick={executeDecision}
                className={cn("rounded-full px-5 h-9 text-xs font-semibold cursor-pointer", modalConfig.confirmClass)}
              >
                {isProcessing ? "Memproses..." : modalConfig.confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmationDialog
        open={showConfirmDelete}
        onOpenChange={setShowConfirmDelete}
        title="Hapus Dataset?"
        description={
          canDeletePermanent
            ? `Dataset "${dataset.title}" akan dihapus secara permanen dari sistem dan portal CKAN. Tindakan ini tidak dapat dibatalkan.`
            : `Dataset "${dataset.title}" akan dihapus. Dataset yang belum dikirim ke Walidata dapat dihapus oleh Operator OPD. Tindakan ini tidak dapat dibatalkan.`
        }
        confirmLabel="Ya, Hapus Sekarang"
        cancelLabel="Batal"
        variant="destructive"
        onConfirm={handleDelete}
      />
    </>
  );

  if (variant === "banner") {
    const currentStepIdx = getStepIndex(dataset.status);
    const guidance = getBannerGuidance(dataset.status, session.role, dataset.organization);
    const toneStyles = {
      emerald: "border-emerald-200 bg-emerald-50/60",
      amber: "border-amber-200 bg-amber-50/70",
      blue: "border-blue-200 bg-blue-50/60",
      slate: "border-slate-200 bg-slate-50/70",
    }[guidance.tone];

    const titleTone = {
      emerald: "text-emerald-900",
      amber: "text-amber-900",
      blue: "text-blue-900",
      slate: "text-slate-900",
    }[guidance.tone];

    return (
      <>
        {modals}
        <Card className={cn("overflow-hidden border shadow-sm", toneStyles)}>
          {/* Clean 3-Step Workflow Progress */}
          <div className="bg-white/90 px-5 py-3.5 border-b border-slate-200/70">
            <div className="flex items-center justify-between gap-2 overflow-x-auto">
              {WORKFLOW_STEPS.map((step, i) => {
                const isRejectedAtStep = dataset.status === "Need Revision" && i === 1;
                const isCompleted = i < currentStepIdx || dataset.status === "Published";
                const isCurrent = i === currentStepIdx && dataset.status !== "Published";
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
                        <RotateCcw className="size-3.5" />
                      ) : isCompleted ? (
                        <CheckCircle2 className="size-3.5" />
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
                    {i < WORKFLOW_STEPS.length - 1 && (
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
              <h3 className={cn("text-sm font-bold", titleTone)}>{guidance.title}</h3>
              <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">{guidance.description}</p>
            </div>
            <div className="shrink-0">{actionButtons}</div>
          </div>
        </Card>
      </>
    );
  }

  if (!canApprove && !canReject && otherStatuses.length === 0 && !showDeleteButton) {
    return null;
  }

  if (variant === "inline") {
    return (
      <>
        {modals}
        {actionButtons}
      </>
    );
  }

  return (
    <>
      {modals}
      <Card className="p-4 shadow-sm border border-slate-200">
        <h3 className="text-sm font-bold text-slate-700 mb-3 uppercase tracking-wider">Keputusan Approval</h3>
        {actionButtons}
      </Card>
    </>
  );
}
