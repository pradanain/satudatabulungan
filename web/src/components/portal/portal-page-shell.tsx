import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";
import { type ActiveMenu, PortalHeader } from "@/components/portal/portal-header";
import { PortalFooter } from "@/components/portal/portal-footer";
import { getOptionalInternalSession } from "@/lib/utils/internal-auth-server";

interface PortalPageShellProps {
  activeMenu?: ActiveMenu;
  children: ReactNode;
  mainClassName?: string;
}

export async function PortalPageShell({ activeMenu = "none", children, mainClassName }: PortalPageShellProps) {
  const session = await getOptionalInternalSession().catch(() => null);

  return (
    <div className="page-shell">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[110] focus:rounded-xl focus:bg-(--color-primary) focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Lewati ke konten utama
      </a>
      <PortalHeader activeMenu={activeMenu} isAuthenticated={Boolean(session)} />
      <main id="main-content" className={cn("portal-shell flex min-h-0 flex-1 flex-col gap-4 py-4 sm:gap-5 sm:py-5", mainClassName)}>
        {children}
      </main>
      <PortalFooter />
    </div>
  );
}
