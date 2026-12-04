import { useEffect, useState } from "react";
import type { BackendStatusResult } from "../../../shared/backend";

const retryInterval = 1000;

export function useBackendStatus(): {
  result: BackendStatusResult | null;
  retry: () => void;
} {
  const [result, setResult] = useState<BackendStatusResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const system = window.api?.system;
    if (!system) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async (): Promise<void> => {
      const response = await system.status().catch((): BackendStatusResult => ({
        status: "error",
        code: "BACKEND_UNAVAILABLE"
      }));
      if (cancelled) return;
      setResult(response);
      if (
        response.status === "ok" &&
        (response.data.backend.status === "STARTING" || response.data.db.status === "MIGRATING")
      ) {
        timer = setTimeout(() => void check(), retryInterval);
      }
    };
    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attempt]);

  return {
    result,
    retry: () => {
      setResult(null);
      setAttempt((value) => value + 1);
    }
  };
}
