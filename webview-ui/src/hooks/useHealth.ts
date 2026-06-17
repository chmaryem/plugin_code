import { useBackendStore, type HealthResponse } from "../store/backendStore";
import { useSettingsStore } from "../store/settingsStore";

function normalizeHealthResponse(data: unknown): HealthResponse {
  const raw = data as Partial<HealthResponse>;

  return {
    status: typeof raw.status === "string" ? raw.status : "unknown",
    version: typeof raw.version === "string" ? raw.version : "",
    services:
      raw.services && typeof raw.services === "object"
        ? raw.services
        : {},
  };
}

export function useHealth() {
  const backendUrl = useSettingsStore((state) => state.backendUrl);
  const token = useSettingsStore((state) => state.authToken);

  const setChecking = useBackendStore((state) => state.setChecking);
  const setHealth = useBackendStore((state) => state.setHealth);
  const setOffline = useBackendStore((state) => state.setOffline);

  async function checkHealth() {
    setChecking();

    try {
      const response = await fetch(`${backendUrl.replace(/\/$/, "")}/health`, {
        method: "GET",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data: unknown = await response.json();
      const health = normalizeHealthResponse(data);

      setHealth(health);
      return health;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setOffline(message);
      throw error;
    }
  }

  return { checkHealth };
}