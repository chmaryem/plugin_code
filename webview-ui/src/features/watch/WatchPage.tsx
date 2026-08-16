import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  Loader2,
  LockKeyhole,
  LogIn,
  RefreshCw,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { useSettingsStore } from "../../store/settingsStore";
import { authApi } from "../../api/authApi";

// publisher.name from the extension manifest → the vscode:// deep-link authority.
const EXT_ID = "code-auditor.code-auditor-vscode";
const POLL_MS = 2000;

type ConnState = "idle" | "minting" | "waiting" | "connected" | "expired" | "error";

function fmtSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function WatchPage() {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const backendUrl = useSettingsStore((s) => s.backendUrl);

  const [conn, setConn] = useState<ConnState>("idle");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [ttl, setTtl] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");

  const timersRef = useRef<{ poll?: number; tick?: number }>({});

  const clearTimers = useCallback(() => {
    if (timersRef.current.poll) window.clearInterval(timersRef.current.poll);
    if (timersRef.current.tick) window.clearInterval(timersRef.current.tick);
    timersRef.current = {};
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Stop polling when the page unmounts.
  useEffect(() => clearTimers, [clearTimers]);

  async function openInVsCode() {
    clearTimers();
    setConn("minting");
    setErrorMsg("");
    try {
      const { pairing_token, expires_in } = await authApi.createPairingToken();
      const url =
        `vscode://${EXT_ID}/auth?token=${encodeURIComponent(pairing_token)}` +
        `&backend=${encodeURIComponent(backendUrl)}`;

      setTtl(expires_in);
      setSecondsLeft(expires_in);
      setConn("waiting");
      const deadline = Date.now() + expires_in * 1000;

      timersRef.current.tick = window.setInterval(() => {
        setSecondsLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
      }, 1000);

      timersRef.current.poll = window.setInterval(async () => {
        try {
          const { status: pairing } = await authApi.pairingStatus(pairing_token);
          if (pairing === "redeemed") {
            clearTimers();
            setConn("connected");
          } else if (pairing === "expired") {
            clearTimers();
            setConn("expired");
          }
        } catch {
          // Transient network error — keep polling until the token deadline.
          if (Date.now() > deadline) {
            clearTimers();
            setConn("expired");
          }
        }
      }, POLL_MS);

      window.location.href = url;
    } catch {
      clearTimers();
      setConn("error");
      setErrorMsg("Could not create a pairing token. Please sign in again on the dashboard.");
    }
  }

  const Shell = ({ children }: { children: React.ReactNode }) => (
    <div className="min-h-screen bg-[#0B1020] text-slate-100">
      <header className="flex h-16 items-center justify-between border-b border-caBorder bg-caSurface px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-caPrimary/15 text-caPrimary">
            <Eye size={22} />
          </div>
          <div>
            <div className="text-sm font-black text-white">Code Auditor Watch</div>
            <div className="text-xs text-slate-500">Local VS Code plugin access</div>
          </div>
        </div>

        <button
          onClick={() => (window.location.href = "/")}
          className="rounded-full border border-caBorder bg-caBg px-4 py-2 text-xs font-bold text-slate-300 hover:border-caPrimary/40 hover:text-white"
        >
          Back to dashboard
        </button>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12">{children}</main>
    </div>
  );

  if (status === "loading") {
    return (
      <Shell>
        <div className="flex items-center justify-center py-24 text-slate-400">
          <Loader2 size={28} className="animate-spin text-caPrimary" />
        </div>
      </Shell>
    );
  }

  if (status !== "authenticated") {
    return (
      <Shell>
        <section className="mx-auto max-w-xl rounded-3xl border border-caBorder bg-caSurface p-8 text-center shadow-2xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-caPrimary/15 text-caPrimary">
            <LockKeyhole size={30} />
          </div>
          <h1 className="mt-6 text-2xl font-black text-white">Sign in required</h1>
          <p className="mt-3 text-sm leading-7 text-slate-400">
            Watch mode runs locally but is authorized by your account. Sign in on the dashboard
            first, then come back to connect VS Code.
          </p>
          <button
            onClick={() => (window.location.href = "/")}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-2xl bg-caPrimary px-5 py-3 text-sm font-black text-white hover:brightness-110"
          >
            <LogIn size={16} /> Go to sign in
          </button>
        </section>
      </Shell>
    );
  }

  const statusChip = (() => {
    switch (conn) {
      case "minting":
        return (
          <span className="inline-flex items-center gap-2 text-caInfo">
            <Loader2 size={16} className="animate-spin" /> Creating pairing link…
          </span>
        );
      case "waiting":
        return (
          <span className="inline-flex items-center gap-2 text-caInfo">
            <Loader2 size={16} className="animate-spin" /> Waiting for VS Code… ({fmtSeconds(secondsLeft)})
          </span>
        );
      case "connected":
        return (
          <span className="inline-flex items-center gap-2 text-caSuccess">
            <CheckCircle2 size={16} /> Connected to VS Code
          </span>
        );
      case "expired":
        return (
          <span className="inline-flex items-center gap-2 text-amber-400">
            <AlertTriangle size={16} /> Pairing link expired
          </span>
        );
      case "error":
        return (
          <span className="inline-flex items-center gap-2 text-red-400">
            <AlertTriangle size={16} /> Connection error
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-2 text-slate-400">
            <CheckCircle2 size={16} className="text-caSuccess" /> Signed in — ready to connect
          </span>
        );
    }
  })();

  // Live progress: each step is "done" | "active" | "failed" | "todo".
  const steps: { label: string; detail: string; state: "done" | "active" | "failed" | "todo" }[] = [
    {
      label: "Pairing link created",
      detail:
        conn === "waiting" || conn === "connected"
          ? `Single-use link, valid ${fmtSeconds(ttl)}`
          : "A single-use, short-lived link is minted for your account.",
      state:
        conn === "minting"
          ? "active"
          : conn === "waiting" || conn === "connected" || conn === "expired"
            ? "done"
            : "todo",
    },
    {
      label: "VS Code redeems the link",
      detail:
        conn === "waiting"
          ? `Waiting for the extension… expires in ${fmtSeconds(secondsLeft)}`
          : conn === "expired"
            ? "The link expired before VS Code redeemed it."
            : "VS Code opens and the extension exchanges the link for your session.",
      state:
        conn === "waiting"
          ? "active"
          : conn === "connected"
            ? "done"
            : conn === "expired"
              ? "failed"
              : "todo",
    },
    {
      label: "Watch mode starts",
      detail:
        conn === "connected"
          ? "Pick your project folder in VS Code — Watch mode starts on it."
          : "You pick your project folder in VS Code and Watch mode starts on it.",
      state: conn === "connected" ? "done" : "todo",
    },
  ];

  const showTroubleshooting = conn === "waiting" && ttl - secondsLeft > 15;

  return (
    <Shell>
      <section className="relative overflow-hidden rounded-[2rem] border border-caBorder bg-caSurface p-8 shadow-2xl shadow-black/30">
        <div className="absolute left-[-10%] top-[-30%] h-80 w-96 rounded-full bg-caPrimary/25 blur-3xl" />
        <div className="absolute right-[-10%] bottom-[-30%] h-80 w-96 rounded-full bg-caInfo/15 blur-3xl" />

        <div className="relative mx-auto max-w-3xl text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-white text-caPrimary shadow-xl shadow-caPrimary/25">
            <Eye size={32} />
          </div>
          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.25em] text-caPrimary">
            Watch Mode
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight text-white md:text-5xl">
            Connect Watch mode to VS Code
          </h1>
          <p className="mt-5 text-base leading-8 text-slate-300">
            Signed in as{" "}
            <span className="font-bold text-white">{user?.email}</span>. One click opens VS Code and
            securely hands your session to the extension — no codes to copy.
          </p>
        </div>
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="rounded-3xl border border-caBorder bg-caSurface p-6">
          <div className="text-sm font-black">{statusChip}</div>

          <h2 className="mt-4 text-xl font-black text-white">Open your project in VS Code</h2>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            One click opens VS Code and hands it a short-lived pairing token. VS Code then lets you
            <span className="font-semibold text-slate-200"> browse and pick your project folder</span> —
            no path to type — and Watch mode starts automatically.
          </p>

          <div className="mt-4">
            <button
              onClick={openInVsCode}
              disabled={conn === "minting"}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-caPrimary px-5 py-3 text-sm font-black text-white hover:brightness-110 disabled:opacity-60 md:w-auto"
            >
              {conn === "minting" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : conn === "expired" || conn === "error" ? (
                <RefreshCw size={16} />
              ) : (
                <ExternalLink size={16} />
              )}
              {conn === "expired" || conn === "error"
                ? "Generate a new link"
                : "Open & connect VS Code"}
            </button>
          </div>

          {conn === "connected" ? (
            <div className="mt-5 rounded-2xl border border-caSuccess/30 bg-caSuccess/10 p-4 text-sm text-caSuccess">
              VS Code is connected. Pick your project folder in VS Code if it is asking — Watch mode
              starts on it automatically.
            </div>
          ) : null}

          {conn === "expired" ? (
            <div className="mt-5 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-300">
              The pairing link expired before VS Code redeemed it. Generate a new link and try
              again — the Code Auditor extension must be installed in VS Code.
            </div>
          ) : null}

          {showTroubleshooting ? (
            <div className="mt-5 rounded-2xl border border-caInfo/30 bg-caInfo/10 p-4 text-sm text-caInfo">
              Nothing happening in VS Code? Make sure the Code Auditor extension is installed and
              approve the &ldquo;Open URI&rdquo; prompt if VS Code shows one.
            </div>
          ) : null}

          {errorMsg ? (
            <div className="mt-5 rounded-2xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-300">
              {errorMsg}
            </div>
          ) : null}
        </div>

        <aside className="space-y-6">
          <div className="rounded-3xl border border-caInfo/30 bg-caInfo/10 p-6">
            <h3 className="text-lg font-black text-white">Connection status</h3>
            <ol className="mt-4 space-y-4">
              {steps.map((step, i) => (
                <li key={step.label} className="flex items-start gap-3">
                  <span
                    className={
                      "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black " +
                      (step.state === "done"
                        ? "bg-caSuccess/20 text-caSuccess"
                        : step.state === "active"
                          ? "bg-caInfo/20 text-caInfo"
                          : step.state === "failed"
                            ? "bg-amber-400/20 text-amber-400"
                            : "bg-white/5 text-slate-500")
                    }
                  >
                    {step.state === "done" ? (
                      <CheckCircle2 size={14} />
                    ) : step.state === "active" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : step.state === "failed" ? (
                      <AlertTriangle size={14} />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <div>
                    <div
                      className={
                        "text-sm font-bold " +
                        (step.state === "todo" ? "text-slate-400" : "text-white")
                      }
                    >
                      {step.label}
                    </div>
                    <div className="mt-0.5 text-xs leading-5 text-slate-400">{step.detail}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </section>
    </Shell>
  );
}
