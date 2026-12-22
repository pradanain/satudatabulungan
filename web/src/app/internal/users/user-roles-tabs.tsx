"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X, Plus, ChevronDown, ChevronRight, AlertTriangle } from "lucide-react";
import { UserTable } from "./user-table";
import { UserFormModal } from "./user-form-modal";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToastNotification } from "@/components/ui/toast-popup";
import { internalRoleLabels, hasPermission } from "@/lib/utils/internal-auth";
import { cn } from "@/lib/utils/cn";
import type { InternalOrganization, InternalRole } from "@/lib/types/internal";
import type { PublicInternalUser } from "@/lib/services/internal-store";

type UserRolesTabsProps = {
  initialAccounts: PublicInternalUser[];
  organizations: InternalOrganization[];
  currentUserId: string;
};

type PermissionMatrixRow = {
  label: string;
  check: (role: InternalRole) => "full" | "view" | "own" | "recommend" | false;
};

type PermissionGroup = {
  groupLabel: string;
  rows: PermissionMatrixRow[];
};

const permissionGroups: PermissionGroup[] = [
  {
    groupLabel: "Dataset",
    rows: [
      { label: "Lihat seluruh dataset", check: (r) => hasPermission(r, "dataset.view_all") ? "view" : hasPermission(r, "dataset.view_own_opd") ? "own" : false },
      { label: "Buat draft dataset OPD", check: (r) => hasPermission(r, "dataset.create_own_opd") ? "full" : false },
      { label: "Edit draft dataset OPD", check: (r) => hasPermission(r, "dataset.edit_draft_own_opd") ? "full" : false },
      { label: "Upload file resource", check: (r) => hasPermission(r, "dataset.upload_file") ? "full" : false },
      { label: "Edit metadata", check: (r) => hasPermission(r, "dataset.edit_metadata") ? "full" : false },
      { label: "Submit dataset", check: (r) => hasPermission(r, "dataset.submit") ? "full" : false },
    ],
  },
  {
    groupLabel: "Review & Validasi",
    rows: [
      { label: "Review dataset", check: (r) => hasPermission(r, "dataset.review") ? "full" : false },
      { label: "Tambah catatan review", check: (r) => hasPermission(r, "dataset.add_review_note") ? "full" : false },
      { label: "Minta revisi", check: (r) => hasPermission(r, "dataset.request_revision") ? "full" : false },
      { label: "Approve dataset", check: (r) => hasPermission(r, "dataset.approve") ? "full" : false },
    ],
  },
  {
    groupLabel: "Publikasi",
    rows: [
      { label: "Publish dataset", check: (r) => hasPermission(r, "dataset.publish") ? "full" : false },
      { label: "Unpublish dataset", check: (r) => hasPermission(r, "dataset.unpublish") ? "full" : false },
      { label: "Arsip dataset", check: (r) => hasPermission(r, "dataset.archive") ? "full" : false },
      { label: "Pulihkan dari arsip", check: (r) => hasPermission(r, "dataset.restore_from_archive") ? "full" : false },
    ],
  },
  {
    groupLabel: "Monitoring & Evaluasi",
    rows: [
      { label: "Lihat monitoring", check: (r) => hasPermission(r, "monitoring.view_all") ? "view" : hasPermission(r, "monitoring.view_own_opd") ? "own" : false },
      { label: "Buat catatan evaluasi", check: (r) => hasPermission(r, "monitoring.create_evaluation_note") ? "full" : false },
      { label: "Tugaskan tindak lanjut", check: (r) => hasPermission(r, "monitoring.assign_follow_up") ? "full" : false },
    ],
  },
  {
    groupLabel: "Master Data & Portal",
    rows: [
      { label: "Kelola topik", check: (r) => hasPermission(r, "master_data.manage_topics") ? "full" : hasPermission(r, "master_data.view_topics") ? "view" : false },
      { label: "Kelola organisasi", check: (r) => hasPermission(r, "master_data.manage_organizations") ? "full" : hasPermission(r, "master_data.view_organizations") ? "view" : false },
      { label: "Kelola pengguna", check: (r) => hasPermission(r, "portal.manage_users") ? "full" : false },
      { label: "Kelola integrasi", check: (r) => hasPermission(r, "portal.manage_integrations") ? "full" : false },
    ],
  },
];

const rolesList: InternalRole[] = ["admin", "sekretariat", "pembina", "walidata", "produsen", "viewer"];

function PermissionIcon({ value }: { value: "full" | "view" | "own" | "recommend" | false }) {
  if (value === "full") return <Check className="mx-auto size-4 text-emerald-500" />;
  if (value === "view") return <span className="mx-auto inline-flex items-center gap-1 text-[10px] font-bold text-sky-600 uppercase tracking-wider">Lihat</span>;
  if (value === "own") return <span className="mx-auto inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 uppercase tracking-wider">OPD</span>;
  if (value === "recommend") return <span className="mx-auto inline-flex items-center gap-1 text-[10px] font-bold text-violet-600 uppercase tracking-wider">Rek.</span>;
  return <X className="mx-auto size-3.5 text-gray-300" />;
}

export function UserRolesTabs({
  initialAccounts,
  organizations,
  currentUserId,
}: UserRolesTabsProps) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<PublicInternalUser[]>(initialAccounts);
  const [activeTab, setActiveTab] = useState<"users" | "permissions">("users");
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(new Set([0]));

  const [modalState, setModalState] = useState<
    { open: false } | { open: true; mode: "create" } | { open: true; mode: "edit"; user: PublicInternalUser }
  >({ open: false });

  const [deleteTarget, setDeleteTarget] = useState<PublicInternalUser | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const toggleGroup = (index: number) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const expandAll = () => setExpandedGroups(new Set(permissionGroups.map((_, i) => i)));
  const collapseAll = () => setExpandedGroups(new Set());

  function handleSaved(savedUser: PublicInternalUser, mode: "create" | "edit") {
    if (mode === "create") {
      setAccounts((prev) => [...prev, savedUser]);
      setSuccessMessage(`Akun @${savedUser.username} berhasil ditambahkan.`);
    } else {
      setAccounts((prev) => prev.map((item) => (item.id === savedUser.id ? savedUser : item)));
      setSuccessMessage(`Akun @${savedUser.username} berhasil diperbarui.`);
    }
    setModalState({ open: false });
    router.refresh();
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/internal/users/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json()) as { success?: boolean; error?: string };
      if (!response.ok || !data.success) {
        throw new Error(data.error ?? "Gagal menghapus akun.");
      }

      setAccounts((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setSuccessMessage(`Akun @${deleteTarget.username} berhasil dihapus.`);
      setDeleteTarget(null);
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Gagal menghapus akun.");
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="grid gap-6">
      {/* Tabs */}
      <div className="flex border-b border-[var(--color-border)] overflow-x-auto hide-scrollbar bg-white rounded-xl p-2 shadow-sm">
        <button
          onClick={() => setActiveTab("users")}
          className={cn(
            "px-5 py-2.5 text-sm font-semibold whitespace-nowrap rounded-lg transition-all",
            activeTab === "users"
              ? "bg-[var(--color-primary)] text-white shadow-sm"
              : "text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-slate-50",
          )}
        >
          Akun ({accounts.length})
        </button>
        <button
          onClick={() => setActiveTab("permissions")}
          className={cn(
            "px-5 py-2.5 text-sm font-semibold whitespace-nowrap rounded-lg transition-all",
            activeTab === "permissions"
              ? "bg-[var(--color-primary)] text-white shadow-sm"
              : "text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-slate-50",
          )}
        >
          Hak Akses
        </button>
      </div>

      {/* Users Tab */}
      {activeTab === "users" && (
        <Card className="flex flex-col shadow-sm border-[var(--color-border)] overflow-hidden bg-white">
          <UserTable
            accounts={accounts}
            currentUserId={currentUserId}
            onEdit={(user) => setModalState({ open: true, mode: "edit", user })}
            onDelete={(user) => setDeleteTarget(user)}
            actionButton={
              <Button
                type="button"
                size="sm"
                onClick={() => setModalState({ open: true, mode: "create" })}
                className="gap-1.5 bg-[var(--color-primary)] hover:bg-[#8f1717] text-white"
              >
                <Plus className="size-4" />
                Tambah Akun
              </Button>
            }
          />
        </Card>
      )}

      {/* Permission Matrix Tab */}
      {activeTab === "permissions" && (
        <Card className="flex flex-col shadow-sm border-[var(--color-border)] p-5 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-lg font-bold">Hak Akses per Role</h3>
              <p className="text-sm text-[var(--color-muted)] mt-0.5">
                Matriks izin berdasarkan <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded">internalRolePermissions</code>.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={expandAll}>Buka Semua</Button>
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={collapseAll}>Tutup Semua</Button>
            </div>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 mb-4 text-xs">
            <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-emerald-500" /> Diizinkan</span>
            <span className="inline-flex items-center gap-1.5"><X className="size-3.5 text-gray-300" /> Tidak</span>
            <span className="inline-flex items-center gap-1.5 text-sky-600 font-bold uppercase tracking-wider" style={{ fontSize: "10px" }}>Lihat <span className="text-[var(--color-muted)] font-normal normal-case tracking-normal text-xs">= Lihat saja</span></span>
            <span className="inline-flex items-center gap-1.5 text-amber-600 font-bold uppercase tracking-wider" style={{ fontSize: "10px" }}>OPD <span className="text-[var(--color-muted)] font-normal normal-case tracking-normal text-xs">= Milik OPD sendiri</span></span>
          </div>

          {/* Collapsible Groups */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm border border-[var(--color-border)] rounded-lg overflow-hidden">
              <thead className="bg-[var(--color-surface-soft)] text-[var(--color-muted)] sticky top-0 z-10">
                <tr>
                  <th className="p-3 text-left font-semibold border-b border-[var(--color-border)] min-w-[220px]">Aktivitas</th>
                  {rolesList.map((role) => (
                    <th key={role} className="p-3 text-center font-semibold border-b border-[var(--color-border)] border-l min-w-[90px]">
                      {internalRoleLabels[role]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {permissionGroups.map((group, gi) => {
                  const isExpanded = expandedGroups.has(gi);
                  return (
                    <Fragment key={`group-${gi}`}>
                      <tr>
                        <td
                          colSpan={rolesList.length + 1}
                          className="p-0 bg-[var(--color-primary)]/5 border-b border-[var(--color-border)]"
                        >
                          <button
                            type="button"
                            onClick={() => toggleGroup(gi)}
                            aria-expanded={isExpanded}
                            className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-bold uppercase tracking-wider text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10 transition-colors"
                          >
                            {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                            <span>{group.groupLabel}</span>
                            <span className="text-[10px] font-normal text-[var(--color-muted)] normal-case tracking-normal">
                              ({group.rows.length} izin)
                            </span>
                          </button>
                        </td>
                      </tr>
                      {isExpanded && group.rows.map((row, ri) => (
                        <tr key={`row-${gi}-${ri}`} className="hover:bg-[var(--color-surface-soft)]/30 border-b border-[var(--color-border)]">
                          <td className="p-3 font-medium text-[var(--color-text)]">{row.label}</td>
                          {rolesList.map((role) => (
                            <td key={role} className="p-3 text-center border-l border-[var(--color-border)]">
                              <PermissionIcon value={row.check(role)} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Add / Edit Account Modal */}
      {modalState.open ? (
        <UserFormModal
          mode={modalState.mode}
          initialUser={modalState.mode === "edit" ? modalState.user : null}
          organizations={organizations}
          isSelf={modalState.mode === "edit" && modalState.user.id === currentUserId}
          onClose={() => setModalState({ open: false })}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Delete Confirmation Modal */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isDeleting) {
              setDeleteTarget(null);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !isDeleting) {
              setDeleteTarget(null);
            }
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-user-modal-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-[var(--color-border)] space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-full bg-red-50 p-2 text-red-600 shrink-0">
                <AlertTriangle className="size-5" />
              </div>
              <div>
                <h3 id="delete-user-modal-title" className="text-base font-bold text-[var(--color-text)]">Hapus Akun?</h3>
                <p className="mt-1 text-sm text-[var(--color-muted)]">
                  Anda yakin ingin menghapus akun{" "}
                  <span className="font-semibold text-[var(--color-text)]">@{deleteTarget.username}</span>{" "}
                  ({deleteTarget.name})? Tindakan ini tidak dapat dibatalkan.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
              >
                Batal
              </Button>
              <Button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                {isDeleting ? "Menghapus..." : "Ya, Hapus Akun"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <ToastNotification message={successMessage} type="success" onClose={() => setSuccessMessage(null)} />
      <ToastNotification message={errorMessage} type="error" onClose={() => setErrorMessage(null)} />
    </div>
  );
}
