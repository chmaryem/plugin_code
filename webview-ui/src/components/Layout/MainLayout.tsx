import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { useUiStore } from "../../store/uiStore";
import { useAuthStore } from "../../store/authStore";
import { useSettingsStore } from "../../store/settingsStore";
import { LoginPage } from "../../features/auth/LoginPage";
import { SettingsPage } from "../../features/settings/SettingsPage";
import { WatchPage } from "../../features/watch/WatchPage";
import { CicdDashboardPage } from "../../features/cicd/CicdDashboardPage";
import { ChatAgentPage } from "../../features/chat/ChatAgentPage";
import { GitSmartPage } from "../../features/git/GitSmartPage";
import { HistoryPage } from "../../features/history/HistoryPage";

function PlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="h-full overflow-auto p-6">
      <div className="rounded-3xl border border-caBorder bg-caSurface p-6 shadow-xl">
        <p className="mb-2 text-sm font-medium text-caPrimary">
          Code Auditor AI
        </p>

        <h1 className="text-2xl font-black text-white">{title}</h1>

        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
          {description}
        </p>
      </div>
    </div>
  );
}

function ActivePage() {
  const activePage = useUiStore((state) => state.activePage);

  switch (activePage) {
    case "settings":
      return <SettingsPage />;

    case "assistant":
      return <ChatAgentPage />;

    case "git":
      return <GitSmartPage />;

    case "cicd":
      return <CicdDashboardPage />;

    case "tests":
      return (
        <PlaceholderPage
          title="Test Generation"
          description="Generate unit tests from code analysis, Watch mode results and CI/CD failures."
        />
      );

    case "proactive":
      return (
        <PlaceholderPage
          title="Proactive Suggestions"
          description="Automatic recommendations for code quality, security, Git risks and deployment blockers."
        />
      );

    case "history":
      return <HistoryPage />;

    default:
      return <ChatAgentPage />;
  }
}

function ThemeApplier() {
  const theme = useSettingsStore((s) => s.settings?.user?.theme ?? "dark");
  const density = useSettingsStore((s) => s.settings?.user?.density ?? "comfortable");
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.setAttribute("data-density", density);
  }, [density]);
  return null;
}

export function MainLayout() {
  const status = useAuthStore((state) => state.status);
  const bootstrap = useAuthStore((state) => state.bootstrap);

  const isWatchStandalone =
    typeof window !== "undefined" &&
    window.location.pathname === "/watch-plugin";

  useEffect(() => {
    if (!isWatchStandalone) {
      void bootstrap();
    }
  }, [bootstrap, isWatchStandalone]);

  if (isWatchStandalone) {
    return <WatchPage />;
  }

  if (status === "loading") {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-caBg text-slate-300">
        <Loader2 size={28} className="animate-spin text-caPrimary" />
      </div>
    );
  }

  if (status !== "authenticated") {
    return <LoginPage />;
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-caBg text-slate-100">
      <ThemeApplier />
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />

        <main className="min-h-0 flex-1 min-w-0">
          <ActivePage />
        </main>
      </div>
    </div>
  );
}