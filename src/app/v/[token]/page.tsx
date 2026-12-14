import type { Metadata } from "next";
import { ConfirmLink } from "@/components/ConfirmLink";
import { Logo } from "@/components/Logo";
import { ZONE_NAME } from "@/lib/config";

export const dynamic = "force-dynamic";
// A one-time link: keep it out of search results and out of any Referer header.
export const metadata: Metadata = { title: `Confirm registration | ${ZONE_NAME}`, robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-5 py-10 text-center">
      <Logo className="mb-6 h-16 w-16" />
      <div className="w-full rounded-2xl border border-edge bg-panel/80 p-8 shadow-glow backdrop-blur">
        <ConfirmLink token={token} />
      </div>
    </main>
  );
}
