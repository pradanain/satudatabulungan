import { redirect } from "next/navigation";
import { InternalLoginForm } from "@/components/internal/internal-login-form";
import { getOptionalInternalSession } from "@/lib/utils/internal-auth-server";

export default async function InternalLandingPage() {
  const session = await getOptionalInternalSession();

  if (session) {
    redirect(session.mustChangePassword ? "/internal/profile?forcePasswordChange=1" : "/internal/dashboard");
  }

  return (
    <div className="internal-page-bg flex min-h-screen items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-5xl">
        <InternalLoginForm />
      </div>
    </div>
  );
}


