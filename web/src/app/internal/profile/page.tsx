import Image from "next/image";
import { InternalLogoutButton } from "@/components/internal/internal-logout-button";
import { InternalPageHeader } from "@/components/internal/internal-page-header";
import { InternalPasswordForm } from "@/components/internal/internal-password-form";
import { InternalShell } from "@/components/internal/internal-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { internalRoleLabels } from "@/lib/utils/internal-auth";
import { loadInternalPortalStore } from "@/lib/services/internal-store";
import { requireInternalSession } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

export default async function InternalProfilePage() {
  const session = await requireInternalSession("profile");
  const store = await loadInternalPortalStore();
  const user = store.users.find((item) => item.id === session.userId);
  const mustChangePassword = Boolean(session.mustChangePassword || user?.mustChangePassword);

  if (mustChangePassword) {
    return (
      <div className="internal-page-bg flex min-h-screen items-center justify-center p-4 sm:p-6">
        <main className="w-full max-w-lg space-y-5">
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-(--color-border) bg-white/95 px-5 py-3.5 shadow-[0_10px_24px_rgba(33,41,52,0.06)]">
            <div className="flex min-w-0 items-center gap-3">
              <Image
                src="/assets/brand/logos/bulungan-bisa-logo.png"
                alt="Bulungan Bisa"
                width={120}
                height={32}
                className="h-8 w-auto shrink-0"
                priority
              />
              <div className="min-w-0 border-l border-(--color-border) pl-3">
                <p className="m-0 truncate text-sm font-semibold text-(--color-text)">{user?.name ?? session.name}</p>
                <p className="m-0 truncate text-xs text-(--color-muted)">@{session.username}</p>
              </div>
            </div>
            <InternalLogoutButton variant="outline" className="shrink-0" />
          </div>

          <InternalPasswordForm forcePasswordChange />
        </main>
      </div>
    );
  }

  return (
    <InternalShell session={session} activeKey="profile">
      <InternalPageHeader
        title="Profil & Ubah Password"
        description={
          mustChangePassword
            ? "Anda masih menggunakan password default. Silakan ubah password terlebih dahulu untuk melanjutkan."
            : "Lihat ringkasan akun aktif dan perbarui password akun Anda."
        }
        badges={
          <div className="flex items-center gap-2">
            <Badge variant="outline">{session.username}</Badge>
            {mustChangePassword ? (
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                Wajib Ganti Password
              </Badge>
            ) : null}
          </div>
        }
      />

      <section className="grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
        <Card className="internal-surface border-transparent p-5 shadow-none sm:p-6">
          <h2 className="m-0 text-xl font-semibold">Informasi Akun</h2>
          <div className="mt-4 grid gap-3 text-sm">
            <div>
              <p className="m-0 text-[var(--color-muted)]">Nama</p>
              <p className="mb-0 mt-1 font-semibold">{user?.name ?? session.name}</p>
            </div>
            <div>
              <p className="m-0 text-[var(--color-muted)]">Username</p>
              <p className="mb-0 mt-1 font-semibold">{session.username}</p>
            </div>
            <div>
              <p className="m-0 text-[var(--color-muted)]">Email</p>
              <p className="mb-0 mt-1 font-semibold">{user?.email ?? session.email}</p>
            </div>
            <div>
              <p className="m-0 text-[var(--color-muted)]">Role</p>
              <p className="mb-0 mt-1 font-semibold">{internalRoleLabels[session.role]}</p>
            </div>
            <div>
              <p className="m-0 text-[var(--color-muted)]">Organisasi</p>
              <p className="mb-0 mt-1 font-semibold">{session.organizationName}</p>
            </div>
          </div>
        </Card>

        <InternalPasswordForm forcePasswordChange={mustChangePassword} />
      </section>
    </InternalShell>
  );
}


