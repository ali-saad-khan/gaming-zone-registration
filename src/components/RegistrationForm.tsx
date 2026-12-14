"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { PHONE_PLACEHOLDER } from "@/lib/phone";
import { validateRegistration, type FieldErrors } from "@/lib/validation";

const inputClass =
  "mt-1 block w-full rounded-lg border border-edge bg-ink px-4 py-3 text-base text-white placeholder:text-slate-500 " +
  "focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400 aria-[invalid=true]:border-rose-400";

type Mode = "whatsapp-otp" | "none";

const RESEND_WAIT_S = 60;
const STATUS_POLL_MS = 3000;
const STATUS_POLL_FOR_MS = 2 * 60 * 1000; // only until the message is sent (or failed), not for ever

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T | null }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, data: (await res.json().catch(() => null)) as T | null };
}

type ApiReply = { ok?: boolean; error?: string; code?: string; waitSeconds?: number };

function OtpStep({ token, to, onRestart }: { token: string; to: string; onRestart: (message: string) => void }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(RESEND_WAIT_S);
  const inputRef = useRef<HTMLInputElement>(null);

  // Tell the customer when the message has left, and bring them back if the number has no WhatsApp.
  useEffect(() => {
    const started = Date.now();
    let stopped = false;
    const timer = setInterval(async () => {
      if (stopped) return;
      if (Date.now() - started > STATUS_POLL_FOR_MS) return clearInterval(timer);
      try {
        const res = await fetch(`/api/register/status?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { state?: string } | null;
        if (data?.state === "sent") {
          setSent(true);
          clearInterval(timer);
        } else if (data?.state === "failed") {
          stopped = true;
          clearInterval(timer);
          onRestart("We couldn't send a WhatsApp message to that number. Check it is right and that it has WhatsApp, then try again.");
        } else if (data?.state === "expired") {
          stopped = true;
          clearInterval(timer);
          onRestart("Your registration expired. Please fill in the form again.");
        }
      } catch {
        /* the next tick tries again */
      }
    }, STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [token, onRestart]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const verify = useCallback(
    async (value: string) => {
      if (busy) return;
      setBusy(true);
      setError("");
      try {
        const { ok, data } = await postJson<ApiReply>("/api/register/verify", { token, code: value });
        if (ok && data?.ok) {
          router.push("/thank-you");
          return; // keep the button disabled while navigating
        }
        if (data?.code === "too_many_attempts" || data?.code === "expired" || data?.code === "already_registered") {
          onRestart(data.error ?? "Please start again.");
          return;
        }
        setError(data?.error ?? "Something went wrong. Please try again.");
        setCode("");
        inputRef.current?.focus();
      } catch {
        setError("We couldn't reach the server. Check your connection and try again.");
      }
      setBusy(false);
    },
    [busy, token, router, onRestart],
  );

  async function resend() {
    if (wait > 0 || busy) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const { ok, data } = await postJson<ApiReply>("/api/register/resend", { token });
      if (ok && data?.ok) {
        setNote("A new code is on its way. Use the newest message.");
        setWait(RESEND_WAIT_S);
        setCode("");
        setSent(false);
      } else if (data?.code === "expired") {
        onRestart(data.error ?? "Please start again.");
        return;
      } else {
        if (data?.code === "too_soon") setWait(data.waitSeconds ?? RESEND_WAIT_S);
        setError(data?.error ?? "We couldn't send a new code. Please try again.");
      }
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
    }
    setBusy(false);
  }

  function onChange(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 6); // a pasted "482 913" works too
    setCode(digits);
    setError("");
    if (digits.length === 6) void verify(digits);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6) void verify(code);
        else setError("Enter the 6-digit code from WhatsApp.");
      }}
      className="space-y-5"
      aria-live="polite"
    >
      <div>
        <h2 className="text-lg font-semibold text-white">Enter the code from WhatsApp</h2>
        <p className="mt-1 text-sm text-slate-300">
          {sent ? "We sent" : "We're sending"} a 6-digit code to <strong>{to}</strong>. Copy it from the message and paste it here.
        </p>
      </div>
      <div>
        <label htmlFor="field-otp" className="block text-sm font-medium text-slate-200">
          Verification code
        </label>
        <input
          id="field-otp"
          ref={inputRef}
          value={code}
          onChange={(e) => onChange(e.target.value)}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={9}
          autoFocus
          placeholder="123456"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "otp-error" : undefined}
          className={`${inputClass} text-center font-mono text-2xl tracking-[0.4em]`}
        />
        {error && (
          <p id="otp-error" role="alert" className="mt-2 text-sm text-rose-300">
            {error}
          </p>
        )}
      </div>
      <button
        type="submit"
        disabled={busy || code.length !== 6}
        className="w-full rounded-lg bg-gradient-to-r from-violet-500 to-cyan-400 px-5 py-3.5 text-base font-semibold text-ink shadow-glow transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Checking…" : "Verify and register"}
      </button>
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={() => void resend()}
          disabled={wait > 0 || busy}
          className="text-violet-200 underline disabled:cursor-not-allowed disabled:text-slate-500 disabled:no-underline"
        >
          {wait > 0 ? `Send again in ${wait}s` : "Send the code again"}
        </button>
        <button type="button" onClick={() => onRestart("")} className="text-slate-400 underline hover:text-slate-200">
          Wrong number? Start again
        </button>
      </div>
      {note && <p className="text-center text-sm text-slate-300">{note}</p>}
    </form>
  );
}

export function RegistrationForm({ mode = "none" }: { mode?: Mode }) {
  const router = useRouter();
  // One token per form load. It lets the server ignore an accidental second send of the same form,
  // and ties the code entry step to this registration.
  const token = useRef<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [otpTo, setOtpTo] = useState<string | null>(null);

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

    const check = validateRegistration(payload);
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
      const { ok, data } = await postJson<{ ok?: boolean; error?: string; fields?: FieldErrors; otp?: { to: string } }>("/api/register", payload);
      if (ok && data?.ok && data.otp) {
        setOtpTo(data.otp.to);
        return;
      }
      if (ok && data?.ok) {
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

  const restart = useCallback((message: string) => {
    token.current = ""; // a fresh registration for the next attempt
    setOtpTo(null);
    setSubmitting(false);
    setFormError(message);
  }, []);

  if (otpTo) return <OtpStep token={token.current} to={otpTo} onRestart={restart} />;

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
          placeholder="Your full name"
          aria-invalid={Boolean(errors.fullName)}
          aria-describedby={errors.fullName ? "err-fullName" : undefined}
          className={inputClass}
        />
        {errors.fullName && <p id="err-fullName" className="mt-1 text-sm text-rose-300">{errors.fullName}</p>}
      </div>

      <div>
        <label htmlFor="field-phone" className="block text-sm font-medium text-slate-200">
          {mode === "whatsapp-otp" ? "Mobile number (WhatsApp)" : "Phone number"}
        </label>
        <input
          id="field-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          maxLength={25}
          placeholder={PHONE_PLACEHOLDER}
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={errors.phone ? "err-phone" : mode === "whatsapp-otp" ? "hint-phone" : undefined}
          className={inputClass}
        />
        {errors.phone ? (
          <p id="err-phone" className="mt-1 text-sm text-rose-300">{errors.phone}</p>
        ) : (
          mode === "whatsapp-otp" && (
            <p id="hint-phone" className="mt-1 text-xs text-slate-400">We&apos;ll send a verification code to this number on WhatsApp.</p>
          )
        )}
      </div>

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
        {submitting ? (mode === "whatsapp-otp" ? "Sending code…" : "Registering…") : mode === "whatsapp-otp" ? "Send verification code" : "Register"}
      </button>
    </form>
  );
}
