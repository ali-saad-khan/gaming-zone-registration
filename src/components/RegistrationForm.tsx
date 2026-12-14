"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { validateRegistration, type FieldErrors } from "@/lib/validation";

const inputClass =
  "mt-1 block w-full rounded-lg border border-edge bg-ink px-4 py-3 text-base text-white placeholder:text-slate-500 " +
  "focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400 aria-[invalid=true]:border-rose-400";

type Verify = { code: string; url: string };

const POLL_MS = 4000;
const POLL_FOR_MS = 10 * 60 * 1000; // then a button takes over, so an idle tab does not poll forever

type Mode = "whatsapp-link" | "whatsapp" | "none";

function VerifyStep({ verify, token, onExpired, onFailed, phone }: { verify: Verify | null; token: string; onExpired: () => void; onFailed: () => void; phone: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [linkState, setLinkState] = useState<"queued" | "sent">("queued");
  const done = useRef(false);

  const check = useCallback(async () => {
    if (done.current) return;
    try {
      const res = await fetch(`/api/register/status?token=${encodeURIComponent(token)}`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { state?: string } | null;
      if (data?.state === "verified") {
        done.current = true;
        router.push("/thank-you");
      } else if (data?.state === "expired") {
        done.current = true;
        onExpired();
      } else if (data?.state === "failed") {
        done.current = true;
        onFailed();
      } else {
        if (data?.state === "sent") setLinkState("sent");
        setNote(verify ? "Not confirmed yet. Send the WhatsApp message, then check again." : "");
      }
    } catch {
      setNote("We couldn't reach the server. Check your connection.");
    }
  }, [token, router, onExpired, onFailed, verify]);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) clearInterval(timer);
      else void check();
    }, POLL_MS);
    // Coming back from WhatsApp: check straight away instead of waiting for the next tick.
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  if (!verify) {
    return (
      <div className="space-y-5" aria-live="polite">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {linkState === "sent" ? "Check your WhatsApp" : "Sending a WhatsApp message…"}
          </h2>
          <p className="mt-1 text-sm text-slate-300">
            {linkState === "sent" ? (
              <>
                We sent a message to <strong>{phone}</strong>. Open it and tap the link to finish registering. This page updates by itself.
              </>
            ) : (
              <>We&apos;re sending a confirmation link to <strong>{phone}</strong>. This takes a few seconds.</>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void check()}
          className="w-full rounded-lg border border-violet-400 px-5 py-3 text-sm font-semibold text-violet-200 hover:bg-violet-500/10 focus:outline-none focus:ring-2 focus:ring-violet-400"
        >
          I&apos;ve tapped the link, check now
        </button>
        <button type="button" onClick={onExpired} className="w-full text-center text-sm text-slate-400 underline hover:text-slate-200">
          Wrong number? Start again
        </button>
        {note && <p className="text-center text-sm text-slate-300">{note}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5" aria-live="polite">
      <div>
        <h2 className="text-lg font-semibold text-white">One last step: confirm your WhatsApp number</h2>
        <p className="mt-1 text-sm text-slate-300">
          Tap the button. WhatsApp opens with a message ready to send. Press <strong>Send</strong> and you&apos;re registered. Nothing is saved until you do.
        </p>
      </div>
      <a
        href={verify.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-full rounded-lg bg-emerald-400 px-5 py-3.5 text-center text-base font-semibold text-ink shadow-glow transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-panel"
      >
        Open WhatsApp and send
      </a>
      <p className="text-center text-xs text-slate-400">
        Your code: <span className="font-mono text-slate-200">{verify.code}</span> (valid for 30 minutes)
      </p>
      <button
        type="button"
        onClick={() => void check()}
        className="w-full rounded-lg border border-violet-400 px-5 py-3 text-sm font-semibold text-violet-200 hover:bg-violet-500/10 focus:outline-none focus:ring-2 focus:ring-violet-400"
      >
        I&apos;ve sent it, check now
      </button>
      {note && <p className="text-center text-sm text-slate-300">{note}</p>}
    </div>
  );
}

export function RegistrationForm({ mode = "none" }: { mode?: Mode }) {
  const whatsapp = mode === "whatsapp"; // the customer sends us a code (no phone field)
  const linkMode = mode === "whatsapp-link"; // we send a link to the typed number
  const [verify, setVerify] = useState<Verify | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const router = useRouter();
  // One token per form load. It lets the server ignore an accidental second send of the same form.
  const token = useRef<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    const form = new FormData(e.currentTarget);
    if (!token.current) token.current = crypto.randomUUID();

    const payload = {
      fullName: String(form.get("fullName") ?? ""),
      phone: String(form.get("phone") ?? ""),
      email: String(form.get("email") ?? ""),
      marketingConsent: form.get("marketingConsent") === "on",
      clientToken: token.current,
      website: String(form.get("website") ?? ""), // honeypot
    };

    const check = validateRegistration(payload, { requirePhone: !whatsapp });
    if (!check.ok) {
      setErrors(check.errors);
      setFormError("");
      document.getElementById(`field-${Object.keys(check.errors)[0]}`)?.focus();
      return;
    }

    setErrors({});
    setFormError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; fields?: FieldErrors; verify?: Verify; link?: { queued: boolean } } | null;
      if (res.ok && data?.ok && data.verify) {
        setVerify(data.verify);
        return;
      }
      if (res.ok && data?.ok && data.link) {
        setSentTo(payload.phone.trim());
        setLinkSent(true);
        return;
      }
      if (res.ok && data?.ok) {
        router.push("/thank-you");
        return; // keep the button disabled while navigating
      }
      if (data?.fields) setErrors(data.fields);
      setFormError(data?.error ?? "Something went wrong. Please try again.");
    } catch {
      setFormError("We couldn't reach the server. Check your connection and try again.");
    }
    setSubmitting(false);
  }

  const restart = useCallback(() => {
    token.current = ""; // a fresh code for the next attempt
    setVerify(null);
    setLinkSent(false);
    setFormError(linkMode ? "Please check your details and submit the form again." : "Your confirmation code expired. Please submit the form again.");
  }, [linkMode]);

  const failed = useCallback(() => {
    token.current = "";
    setLinkSent(false);
    setFormError("We couldn't deliver a WhatsApp message to that number. Check the number is right and that it has WhatsApp, then try again.");
  }, []);

  if (verify || linkSent) return <VerifyStep verify={verify} token={token.current} onExpired={restart} onFailed={failed} phone={sentTo} />;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5" aria-describedby={formError ? "form-error" : undefined}>
      <div>
        <label htmlFor="field-fullName" className="block text-sm font-medium text-slate-200">
          Full name
        </label>
        <input
          id="field-fullName"
          name="fullName"
          type="text"
          autoComplete="name"
          required
          maxLength={80}
          placeholder="Alex Morgan"
          aria-invalid={Boolean(errors.fullName)}
          aria-describedby={errors.fullName ? "err-fullName" : undefined}
          className={inputClass}
        />
        {errors.fullName && <p id="err-fullName" className="mt-1 text-sm text-rose-300">{errors.fullName}</p>}
      </div>

      {whatsapp ? (
        <p className="rounded-lg border border-edge bg-ink/60 px-4 py-3 text-sm text-slate-300">
          We confirm your phone number on WhatsApp in the next step, so there&apos;s nothing to type here.
        </p>
      ) : (
      <div>
        <label htmlFor="field-phone" className="block text-sm font-medium text-slate-200">
          Phone number
        </label>
        <input
          id="field-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          maxLength={25}
          placeholder="+1 555 123 4567"
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={errors.phone ? "err-phone" : undefined}
          className={inputClass}
        />
        {errors.phone && <p id="err-phone" className="mt-1 text-sm text-rose-300">{errors.phone}</p>}
      </div>
      )}

      <div>
        <label htmlFor="field-email" className="block text-sm font-medium text-slate-200">
          Email address
        </label>
        <input
          id="field-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          maxLength={254}
          placeholder="you@example.com"
          aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? "err-email" : undefined}
          className={inputClass}
        />
        {errors.email && <p id="err-email" className="mt-1 text-sm text-rose-300">{errors.email}</p>}
      </div>

      <div className="flex items-start gap-3">
        <input
          id="field-marketingConsent"
          name="marketingConsent"
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 rounded border-edge bg-ink accent-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-400 focus:ring-offset-2 focus:ring-offset-panel"
        />
        <label htmlFor="field-marketingConsent" className="text-sm text-slate-300">
          I&apos;d like to receive offers and news by phone or email. (Optional. You can say no and still register.)
        </label>
      </div>

      {/* Honeypot: hidden from people and screen readers, bots tend to fill it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="field-website">Leave this field empty</label>
        <input id="field-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      {formError && (
        <p id="form-error" role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {formError}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-gradient-to-r from-violet-500 to-cyan-400 px-5 py-3.5 text-base font-semibold text-ink shadow-glow transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? "Registering…" : "Register"}
      </button>
    </form>
  );
}
