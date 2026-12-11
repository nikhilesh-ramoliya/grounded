"use client";

import type { UsageResponse } from "@grounded/shared";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

export function useUsage() {
  const [usage, setUsage] = useState<UsageResponse | null>(null);

  const refresh = useCallback(async () => {
    try {
      setUsage(await api.getUsage());
    } catch {
      // The indicator is informational: keep the last known figures rather than show an error.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { usage, refresh };
}
