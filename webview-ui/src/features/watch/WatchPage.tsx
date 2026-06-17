import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  LockKeyhole,
  LogIn,
} from "lucide-react";
import { useAuthStore } from "../../store/authStore";
import { useSettingsStore } from "../../store/settingsStore";
import { authApi } from "../../api/authApi";

// publisher.name from the extension manifest → the vscode:// deep-link authority.
const EXT_ID = "code-auditor.code-auditor-vscode";

export function WatchPage() {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const backendUrl = useSettingsStore((s) => s.backendUrl);

  const [message, setMessage] = useState("");
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState(false);

  const installCommand = "code --install-extension code-auditor-ai.watch-mode.vsix";

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  async function openInVsCode() {
    setOpening(true);
    setMessage("");
    try {
      const { pairing_token } = await authApi.createPairingToken();
      const url =
        `vscode://${EXT_ID}/auth?token=${encodeURIComponent(pairing_token)}` +
        `&backend=${encodeURIComponent(backendUrl)}`;
      setMessage("Opening VS Code… approve the prompt, then pick your project folder when VS Code asks.");
      window.location.href = url;
    } catch {
      setMessage("Could not create a pairing token. Please sign in again on the dashboard.");
    } finally {
      setOpening(false);
    }
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(installCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setMessage("Could not copy command. Please copy it manually.");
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
          <div className="flex items-center gap-2 text-sm font-black text-white">
            <CheckCircle2 size={16} className="text-caSuccess" />
            Authorized
          </div>

          <h2 className="mt-4 text-xl font-black text-white">Open your project in VS Code</h2>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            One click opens VS Code and hands it a short-lived pairing token. VS Code then lets you
            <span className="font-semibold text-slate-200"> browse and pick your project folder</span> —
            no path to type — and Watch mode starts automatically.
          </p>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <button
              onClick={openInVsCode}
              disabled={opening}
              className="flex items-center justify-center gap-2 rounded-2xl bg-caPrimary px-5 py-3 text-sm font-black text-white hover:brightness-110 disabled:opacity-60"
            >
              {opening ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <ExternalLink size={16} />
              )}
              Open & connect VS Code
            </button>

            <button
              onClick={copyCommand}
              className="flex items-center justify-center gap-2 rounded-2xl border border-caBorder bg-caSurface2 px-5 py-3 text-sm font-black text-white hover:border-caInfo/40"
            >
              <Copy size={16} />
              {copied ? "Copied" : "Copy install command"}
            </button>
          </div>

          {message ? (
            <div className="mt-5 rounded-2xl border border-caInfo/30 bg-caInfo/10 p-4 text-sm text-caInfo">
              {message}
            </div>
          ) : null}
        </div>

        <aside className="space-y-6">
          <div className="rounded-3xl border border-caInfo/30 bg-caInfo/10 p-6">
            <h3 className="text-lg font-black text-white">How the handoff works</h3>
            <ol className="mt-3 space-y-2 text-sm leading-6 text-slate-300">
              <li>1. Dashboard mints a 90-second pairing token.</li>
              <li>2. VS Code opens via <code className="text-caInfo">vscode://</code> with the token.</li>
              <li>3. The extension redeems it and stores your session securely.</li>
              <li>4. Pick your project folder — Watch mode starts on it.</li>
            </ol>
          </div>

          <div className="rounded-3xl border border-caBorder bg-caSurface p-6">
            <h3 className="text-lg font-black text-white">Install command</h3>
            <div className="mt-4 rounded-2xl border border-caBorder bg-black/30 p-4">
              <code className="block break-words font-mono text-xs leading-6 text-caSuccess">
                {installCommand}
              </code>
            </div>
          </div>
        </aside>
      </section>
    </Shell>
  );
}