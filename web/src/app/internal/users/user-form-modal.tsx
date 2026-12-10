"use client";

import { useState } from "react";
import { Eye, EyeOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { internalRoleLabels } from "@/lib/utils/internal-auth";
import type { InternalOrganization, InternalRole } from "@/lib/types/internal";
import type { PublicInternalUser } from "@/lib/services/internal-store";

const ROLE_OPTIONS: InternalRole[] = [
  "admin",
  "sekretariat",
  "pembina",
  "walidata",
  "produsen",
  "viewer",
];

export type UserFormModalProps = {
  mode: "create" | "edit";
  initialUser?: PublicInternalUser | null;
  organizations: InternalOrganization[];
  isSelf?: boolean;
  onClose: () => void;
  onSaved: (user: PublicInternalUser, mode: "create" | "edit") => void;
};

export function UserFormModal({
  mode,
  initialUser,
  organizations,
  isSelf = false,
  onClose,
  onSaved,
}: UserFormModalProps) {
  const [name, setName] = useState(initialUser?.name ?? "");
  const [username, setUsername] = useState(initialUser?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState(initialUser?.email ?? "");
  const [phone, setPhone] = useState(initialUser?.phone && initialUser.phone !== "-" ? initialUser.phone : "");
  const [role, setRole] = useState<InternalRole>(initialUser?.role ?? "produsen");
  const [organizationId, setOrganizationId] = useState(
    initialUser?.organizationId ?? organizations[0]?.id ?? "opd-dkip",
  );
  const [status, setStatus] = useState<"Aktif" | "Nonaktif">(initialUser?.status ?? "Aktif");
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(
    mode === "create" ? role !== "admin" : Boolean(initialUser?.mustChangePassword),
  );
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setIsPending(true);

    try {
      const endpoint =
        mode === "create"
          ? "/api/internal/users"
          : `/api/internal/users/${encodeURIComponent(initialUser!.id)}`;
      const method = mode === "create" ? "POST" : "PATCH";

      const body: Record<string, unknown> = {
        name: name.trim(),
        username: username.trim().toLowerCase(),
        email: email.trim() || `${username.trim().toLowerCase()}@bulungankab.go.id`,
        phone: phone.trim() || "-",
        role,
        organizationId,
        status,
        mustChangePassword,
      };

      if (mode === "create" || password.trim().length > 0) {
        body.password = password.trim();
      }

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = (await response.json()) as {
        success?: boolean;
        error?: string;
        result?: PublicInternalUser;
      };

      if (!response.ok || !data.success || !data.result) {
        throw new Error(data.error ?? "Gagal menyimpan data akun.");
      }

      onSaved(data.result, mode);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Gagal menyimpan data akun.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isPending) {
          onClose();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isPending) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-form-modal-title"
        className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-[var(--color-border)] overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-6 py-4 bg-[var(--color-surface-soft)]/40">
          <div>
            <h3 id="user-form-modal-title" className="text-lg font-bold text-[var(--color-text)]">
              {mode === "create" ? "Tambah Akun Baru" : "Edit Akun"}
            </h3>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">
              {mode === "create"
                ? "Buat akun baru dan tentukan role serta instansinya."
                : `Perbarui informasi akun @${initialUser?.username}.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--color-muted)] hover:bg-slate-100 hover:text-[var(--color-text)]"
            aria-label="Tutup modal"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[80vh] overflow-y-auto p-6 space-y-4">
          <div className="grid gap-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
              Nama Instansi / Akun *
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Dinas Kesehatan"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Username *
              </label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Contoh: dinkes"
                required
                autoComplete="off"
              />
            </div>

            <div className="grid gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Role *
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as InternalRole)}
                className="h-9 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm text-[var(--color-text)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
              >
                {ROLE_OPTIONS.map((item) => (
                  <option key={item} value={item}>
                    {internalRoleLabels[item]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
              {mode === "create" ? "Password *" : "Password Baru (kosongkan jika tidak diubah)"}
            </label>
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "create" ? "Minimal 4 karakter" : "Isi untuk reset password"}
                required={mode === "create"}
                autoComplete="new-password"
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          <div className="grid gap-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
              OPD / Instansi
            </label>
            <select
              value={organizationId}
              onChange={(e) => setOrganizationId(e.target.value)}
              className="h-9 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm text-[var(--color-text)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Email
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@bulungankab.go.id"
              />
            </div>

            <div className="grid gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                No HP / WhatsApp
              </label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="08xx-xxxx-xxxx"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center pt-1">
            <div className="grid gap-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Status Akun
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "Aktif" | "Nonaktif")}
                disabled={isSelf}
                className="h-9 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm text-[var(--color-text)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)] disabled:opacity-60"
              >
                <option value="Aktif">Aktif</option>
                <option value="Nonaktif">Nonaktif</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-[var(--color-text)] cursor-pointer pt-5">
              <input
                type="checkbox"
                checked={mustChangePassword}
                onChange={(e) => setMustChangePassword(e.target.checked)}
                className="size-4 accent-[var(--color-primary)] rounded"
              />
              <span>Wajib ganti password saat login</span>
            </label>
          </div>

          {errorMessage ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
              {errorMessage}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--color-border)] pt-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
              Batal
            </Button>
            <Button
              type="submit"
              className="bg-[var(--color-primary)] hover:bg-[#8f1717] text-white"
              disabled={isPending}
            >
              {isPending ? "Menyimpan..." : mode === "create" ? "Tambah Akun" : "Simpan Perubahan"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
