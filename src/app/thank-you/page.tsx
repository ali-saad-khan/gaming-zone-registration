import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { ZONE_NAME } from "@/lib/config";
import { SUCCESS_COOKIE } from "@/lib/limiter";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Thank you | ${ZONE_NAME}` };

export default async function ThankYou() {
  const jar = await cookies();
  // Opening this URL directly (without a successful save) sends you back to the form.
  if (!jar.get(SUCCESS_COOKIE)) redirect("/");

  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-5 py-10 text-center">
      <Logo className="mb-6 h-16 w-16" />
      <div className="w-full rounded-2xl border border-edge bg-panel/80 p-8 shadow-glow backdrop-blur">
        <p className="text-4xl" aria-hidden="true">🎮</p>
        <h1 className="mt-3 text-2xl font-bold">You&apos;re registered!</h1>
        <p className="mt-2 text-slate-300">Thanks for joining {ZONE_NAME}. See you at the tables.</p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-lg border border-violet-400 px-5 py-3 font-semibold text-violet-200 hover:bg-violet-500/10 focus:outline-none focus:ring-2 focus:ring-violet-400"
        >
          Register another player
        </Link>
      </div>
    </main>
  );
}
