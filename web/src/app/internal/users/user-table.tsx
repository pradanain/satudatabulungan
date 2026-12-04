"use client";

import { KeyRound, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ClientDataTable, ColumnDef } from "@/components/internal/client-data-table";
import { internalRoleLabels } from "@/lib/utils/internal-auth";
import { cn } from "@/lib/utils/cn";
import type { PublicInternalUser } from "@/lib/services/internal-store";

export function UserTable({
  accounts,
  currentUserId,
  onEdit,
  onDelete,
  actionButton,
}: {
  accounts: PublicInternalUser[];
  currentUserId: string;
  onEdit: (user: PublicInternalUser) => void;
  onDelete: (user: PublicInternalUser) => void;
  actionButton?: React.ReactNode;
}) {
  const columns: ColumnDef<PublicInternalUser>[] = [
    {
      key: "name",
      header: "Nama Instansi / Akun",
      render: (user) => (
        <div className="min-w-[180px] max-w-[260px]">
          <p className="font-bold text-[var(--color-text)] truncate" title={user.name}>
            {user.name}
          </p>
          <p className="text-xs text-[var(--color-muted)] truncate">{user.email}</p>
        </div>
      ),
    },
    {
      key: "username",
      header: "Username",
      render: (user) => (
        <code className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-[var(--color-text)]">
          {user.username}
        </code>
      ),
    },
    {
      key: "role",
      header: "Role",
      render: (user) => (
        <Badge
          variant="secondary"
          className={cn(
            user.role === "admin" && "bg-red-100 text-red-700 hover:bg-red-200",
            user.role === "sekretariat" && "bg-purple-100 text-purple-700 hover:bg-purple-200",
            user.role === "pembina" && "bg-indigo-100 text-indigo-700 hover:bg-indigo-200",
            user.role === "walidata" && "bg-blue-100 text-blue-700 hover:bg-blue-200",
            user.role === "produsen" && "bg-emerald-100 text-emerald-700 hover:bg-emerald-200",
            user.role === "viewer" && "bg-slate-100 text-slate-700 hover:bg-slate-200",
          )}
        >
          {internalRoleLabels[user.role]}
        </Badge>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (user) => (
        <div className="flex flex-col gap-1 items-start">
          {user.status === "Aktif" ? (
            <Badge
              variant="outline"
              className="border-emerald-200 bg-emerald-50 text-emerald-700 whitespace-nowrap"
            >
              Aktif
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="border-gray-200 bg-gray-50 text-gray-700 whitespace-nowrap"
            >
              {user.status}
            </Badge>
          )}
          {user.mustChangePassword ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 whitespace-nowrap">
              <KeyRound className="size-3" />
              Wajib ganti sandi
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Aksi",
      sortable: false,
      className: "text-right",
      render: (user) => {
        const isSelf = user.id === currentUserId;
        return (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onEdit(user)}
              className="h-8 w-8 text-[var(--color-muted)] hover:text-[var(--color-primary)]"
              title="Edit Akun & Password"
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isSelf}
              onClick={() => onDelete(user)}
              className="h-8 w-8 text-[var(--color-muted)] hover:text-red-600 disabled:opacity-35"
              title={isSelf ? "Tidak dapat menghapus akun sendiri" : "Hapus Akun"}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <ClientDataTable
      data={accounts}
      columns={columns}
      searchable={true}
      actionButton={actionButton}
      searchPlaceholder="Cari nama instansi, username, atau role..."
      searchFn={(user, query) => {
        const q = query.toLowerCase();
        return (
          user.name.toLowerCase().includes(q) ||
          user.username.toLowerCase().includes(q) ||
          (user.organizationName || "").toLowerCase().includes(q) ||
          (user.email || "").toLowerCase().includes(q) ||
          internalRoleLabels[user.role].toLowerCase().includes(q)
        );
      }}
      emptyMessage="Belum ada akun terdaftar."
    />
  );
}
