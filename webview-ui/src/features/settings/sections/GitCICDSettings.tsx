import { GitHubGitSettings } from "./GitHubGitSettings";
import { CICDSettingsSection } from "./CICDSettings";

/**
 * Merged "GitHub & CI/CD" settings tab.
 * Combines the (trimmed) Git connection block with the full CI/CD
 * configuration + GitHub secrets management. Each block keeps its own
 * SaveBar since they target different backend endpoints.
 */
export function GitCICDSettings() {
  return (
    <div className="space-y-10">
      <GitHubGitSettings />
      <div className="border-t border-caBorder" />
      <CICDSettingsSection />
    </div>
  );
}
