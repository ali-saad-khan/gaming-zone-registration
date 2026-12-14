import { Logo } from "@/components/Logo";
import { RegistrationForm } from "@/components/RegistrationForm";
import { verificationMode, ZONE_NAME } from "@/lib/config";

// The verification mode is read at request time, so changing the env var needs no rebuild.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-10">
      <header className="mb-6 flex items-center gap-3">
        <Logo />
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-cyan-300">Player registration</p>
          <h1 className="text-2xl font-bold leading-tight">{ZONE_NAME}</h1>
        </div>
      </header>
      <section className="rounded-2xl border border-edge bg-panel/80 p-6 shadow-glow backdrop-blur">
        <p className="mb-5 text-sm text-slate-300">Join in 20 seconds. Fill in your details and you&apos;re registered.</p>
        <RegistrationForm mode={verificationMode()} />
      </section>
      <p className="mt-4 text-center text-xs text-slate-400">
        We only use these details for {ZONE_NAME}. Your information is never shown on this page.
      </p>
    </main>
  );
}
