"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ZONE_NAME } from "@/lib/config";

type State = "working" | "verified" | "already_registered" | "invalid" | "error";

/** Opened from the WhatsApp message. Confirms by itself; the button is only a fallback if the script fails. */
export function ConfirmLink({ token }: { token: string }) {
  const [state, setState] = useState<State>("working");
  const [message, setMessage] = useState("");
  const started = useRef(false);

  async function confirm() {
    setState("working");
    try {
      const res = await fetch("/api/verify-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; status?: State; error?: string } | null;
      if (res.ok && data?.ok && data.status) setState(data.status);
      else {
        setMessage(data?.error ?? "");
        setState("error");
      }
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    if (started.current) return; // React strict mode runs effects twice in development
    started.current = true;
    void confirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === "working") return <p role="status" className="text-slate-300">Confirming your registration…</p>;

  if (state === "verified")
    return (
      <>
        <p className="text-4xl" aria-hidden="true">🎮</p>
        <h1 className="mt-3 text-2xl font-bold">You&apos;re registered!</h1>
        <p className="mt-2 text-slate-300">Thanks for joining {ZONE_NAME}. You can close this page. See you at the tables.</p>
      </>
    );

  if (state === "already_registered")
    return (
      <>
        <h1 className="text-2xl font-bold">Already registered</h1>
        <p className="mt-2 text-slate-300">This phone number or email is already on the list at {ZONE_NAME}, so nothing new was saved.</p>
      </>
    );

  if (state === "invalid")
    return (
      <>
        <h1 className="text-2xl font-bold">This link has expired</h1>
        <p className="mt-2 text-slate-300">Confirmation links work once and for 30 minutes. Please register again.</p>
        <Link href="/" className="mt-6 inline-block rounded-lg border border-violet-400 px-5 py-3 font-semibold text-violet-200 hover:bg-violet-500/10">
          Back to the form
        </Link>
      </>
    );

  return (
    <>
      <h1 className="text-2xl font-bold">We couldn&apos;t confirm just now</h1>
      <p className="mt-2 text-slate-300">{message || "Please try again in a moment."}</p>
      <button
        type="button"
        onClick={() => void confirm()}
        className="mt-6 rounded-lg bg-gradient-to-r from-violet-500 to-cyan-400 px-5 py-3 font-semibold text-ink"
      >
        Try again
      </button>
    </>
  );
}
