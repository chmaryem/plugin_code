import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  KeyRound,
  Loader2,
  Mail,
  Radio,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";

export function LoginPage() {
  const status = useAuthStore((s) => s.status);
  const busy = useAuthStore((s) => s.busy);
  const error = useAuthStore((s) => s.error);
  const info = useAuthStore((s) => s.info);
  const devCode = useAuthStore((s) => s.devCode);
  const storedEmail = useAuthStore((s) => s.email);
  const resendIn = useAuthStore((s) => s.resendIn);

  const requestCode = useAuthStore((s) => s.requestCode);
  const verifyCode = useAuthStore((s) => s.verifyCode);
  const resetToEmail = useAuthStore((s) => s.resetToEmail);

  const [email, setEmail] = useState(storedEmail);
  const [code, setCode] = useState("");
  const [seconds, setSeconds] = useState(0);

  const codeSent = status === "codeSent";

  // Resend cooldown countdown.
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (codeSent) {
      setSeconds(resendIn);
    }
  }, [codeSent, resendIn]);

  useEffect(() => {
    if (seconds <= 0) return;
    timer.current = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(timer.current);
  }, [seconds]);

  function submitEmail(e: React.FormEvent) {
    e.preventDefault();
    void requestCode(email.trim());
  }

  function submitCode(e: React.FormEvent) {
    e.preventDefault();
    void verifyCode(code.trim());
  }

  return (
    <div className="min-h-screen bg-[#0B1020] text-slate-100">
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute left-16 top-24 h-72 w-72 rounded-full bg-caPrimary/20 blur-3xl" />
        <div className="absolute bottom-20 right-24 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
      </div>

      <main className="relative mx-auto flex min-h-screen max-w-6xl items-center justify-center px-6 py-10">
        <section className="grid w-full gap-8 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="flex flex-col justify-center">
            <div className="inline-flex w-fit items-center gap-2 rounded-full border border-caBorder bg-caSurface/70 px-3 py-1 text-xs font-semibold text-caInfo">
              <Radio size={14} /> Live CI/CD Intelligence Platform
            </div>

            <h1 className="mt-6 max-w-3xl text-4xl font-black tracking-tight text-white md:text-6xl">
              Code Auditor AI Command Center
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-8 text-slate-300">
              Sign in with your work email. We send a one-time code — no password to remember. The
              same identity unlocks the dashboard and authorizes local Watch mode in VS Code.
            </p>

            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {[
                ["Passwordless", "One-time code sent to your work email"],
                ["AI Memory", "Redis known failures and similar fixes"],
                ["Local Watch", "Authorized from here, executed locally"],
              ].map(([title, description]) => (
                <div key={title} className="rounded-2xl border border-caBorder bg-caSurface/70 p-4">
                  <div className="text-sm font-bold text-white">{title}</div>
                  <p className="mt-2 text-xs leading-5 text-slate-400">{description}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border border-caBorder bg-caSurface/90 p-7 shadow-2xl shadow-black/30 backdrop-blur">
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-caPrimary text-white shadow-lg shadow-caPrimary/25">
                <Bot size={24} />
              </div>
              <div>
                <h2 className="text-xl font-black text-white">
                  {codeSent ? "Enter your code" : "Sign in"}
                </h2>
                <p className="text-xs text-slate-400">
                  {codeSent ? `Sent to ${storedEmail}` : "Work email required."}
                </p>
              </div>
            </div>

            {!codeSent ? (
              <form onSubmit={submitEmail}>
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold text-slate-300">Work email</span>
                  <div className="relative">
                    <Mail
                      size={18}
                      className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoFocus
                      required
                      className="w-full rounded-2xl border border-caBorder bg-caBg py-3 pl-11 pr-4 text-sm text-white outline-none transition focus:border-caPrimary"
                      placeholder="you@company.com"
                    />
                  </div>
                </label>

                <button
                  disabled={busy}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-caPrimary px-4 py-3 text-sm font-black text-white shadow-lg shadow-caPrimary/20 transition hover:brightness-110 disabled:opacity-60"
                >
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />}
                  Send code
                </button>
              </form>
            ) : (
              <form onSubmit={submitCode}>
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold text-slate-300">
                    Verification code
                  </span>
                  <div className="relative">
                    <KeyRound
                      size={18}
                      className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                      inputMode="numeric"
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                      autoFocus
                      required
                      className="w-full rounded-2xl border border-caBorder bg-caBg py-3 pl-11 pr-4 text-center text-lg font-black tracking-[0.4em] text-white outline-none transition focus:border-caPrimary"
                      placeholder="••••••"
                    />
                  </div>
                </label>

                <button
                  disabled={busy}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-caPrimary px-4 py-3 text-sm font-black text-white shadow-lg shadow-caPrimary/20 transition hover:brightness-110 disabled:opacity-60"
                >
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                  Verify & sign in
                </button>

                <div className="mt-4 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => resetToEmail()}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                  >
                    <ArrowLeft size={13} /> Change email
                  </button>

                  <button
                    type="button"
                    disabled={seconds > 0 || busy}
                    onClick={() => void requestCode(storedEmail)}
                    className="text-caInfo hover:text-white disabled:cursor-not-allowed disabled:text-slate-600"
                  >
                    {seconds > 0 ? `Resend in ${seconds}s` : "Resend code"}
                  </button>
                </div>
              </form>
            )}

            {error ? (
              <div className="mt-5 rounded-2xl border border-caDanger/30 bg-caDanger/10 p-3 text-sm text-caDanger">
                {error}
              </div>
            ) : null}

            {!error && info ? (
              <div className="mt-5 rounded-2xl border border-caInfo/30 bg-caInfo/10 p-3 text-sm text-caInfo">
                {info}
                {devCode ? (
                  <span className="ml-1 font-mono font-black text-white">{devCode}</span>
                ) : null}
              </div>
            ) : null}

            <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">
              <Sparkles size={14} className="text-caInfo" /> Designed for technical defense demos and
              real DevOps use.
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}