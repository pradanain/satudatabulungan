import { InternalPageHeader } from "@/components/internal/internal-page-header";
import { InternalShell } from "@/components/internal/internal-shell";
import { Badge } from "@/components/ui/badge";
import { listInternalUsers } from "@/lib/services/internal-store";
import { requireInternalSession } from "@/lib/utils/internal-auth-server";
import { UserRolesTabs } from "./user-roles-tabs";

export const dynamic = "force-dynamic";

export default async function InternalUsersPage() {
  const session = await requireInternalSession("users");
  const { users, organizations } = await listInternalUsers();

  return (
    <InternalShell session={session} activeKey="users">
      <InternalPageHeader
        title="Manajemen Pengguna"
        description="Kelola akun internal, tambah/edit/hapus pengguna, reset password, dan tinjau matriks hak akses."
        badges={
          users.length > 0 ? (
            <Badge variant="outline">{users.length} pengguna</Badge>
          ) : null
        }
      />

      <UserRolesTabs
        initialAccounts={users}
        organizations={organizations}
        currentUserId={session.userId}
      />
    </InternalShell>
  );
}
