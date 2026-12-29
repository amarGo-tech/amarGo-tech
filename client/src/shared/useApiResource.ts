import { useCallback, useEffect, useRef, useState } from "react";
import { getJson } from "./api";
import { normalizeErrorMessage } from "./errors";
import { createResourceRefresh } from "./resourceRefresh";
import type { ApiState } from "./types";

const defaultErrorMessage = "Өгөгдөл татахад алдаа гарлаа.";

export type ApiResourceState<T> = ApiState<T> & {
  refetch: ReturnType<typeof createResourceRefresh<T>>["refetch"];
};

export function useApiResource<T>(path: string, pollMs?: number): ApiResourceState<T> {
  const [state, setState] = useState<ApiState<T>>({
    data: null,
    loading: true,
    error: null,
  });

  const current = useRef<ApiResourceState<T>["refetch"]>(async () => null);
  const refetch = useCallback<ApiResourceState<T>["refetch"]>((options) => current.current(options), []);

  useEffect(() => {
    const refresh = createResourceRefresh<T>(async (signal, silent) => {
      if (!silent) setState({ data: null, loading: true, error: null });
      const data = await getJson<T>(path, signal);
      if (!signal.aborted) setState({ data, loading: false, error: null });
      return data;
    }, (error, silent) => {
      setState((previous) => silent && previous.data !== null ? previous : {
        data: null,
        loading: false,
        error: normalizeErrorMessage(error, defaultErrorMessage),
      });
    }, pollMs);
    current.current = refresh.refetch;
    const onVisibility = () => refresh.setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
    if (!document.hidden) void refresh.refetch();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      refresh.stop();
    };
  }, [path, pollMs]);

  return { ...state, refetch };
}
