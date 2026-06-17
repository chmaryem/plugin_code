export function SettingsPage() {
  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-6">
        <p className="text-sm font-medium text-caPrimary">Configuration</p>
        <h1 className="mt-2 text-2xl font-bold text-white">Settings</h1>
        <p className="mt-2 text-sm text-slate-400">
          Configure backend, security, AI behavior, Git, CI/CD, and UI preferences.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {[
          ["Backend", "Server URL, health check, auto-start backend."],
          ["Security", "Local mode, bearer token, and SecretStorage."],
          ["AI", "Streaming, proactive suggestions, inline completion."],
          ["Git", "Default branch, owner/repo, safe mode."],
          ["CI/CD", "GitHub repository, SonarCloud key, environment."],
          ["UI", "Theme, compact mode, notifications."],
        ].map(([title, description]) => (
          <section
            key={title}
            className="rounded-2xl border border-caBorder bg-caSurface p-5"
          >
            <h2 className="text-base font-semibold text-white">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">{description}</p>
            <div className="mt-4 rounded-xl border border-dashed border-caBorder bg-caBg p-4 text-xs text-slate-500">
              Form controls will be implemented in Phase 1.2.
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}