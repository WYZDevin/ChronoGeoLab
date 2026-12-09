import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { backendApiService } from '@/services/backend-api-service';
import { setBackendStatus, setBackendTools } from '@/stores/settings-slice';

const HEALTH_CHECK_INTERVAL_MS = 30_000;

export function useBackendInit() {
  const dispatch = useDispatch();
  const [checking, setChecking] = useState(true);
  const request = useRef<symbol>();
  const needsTools = useRef(true);

  // A manual retry refreshes discovery too. Ignore stale replies after a retry or unmount.
  const check = useCallback(async (manual = false) => {
    const id = Symbol();
    request.current = id;
    if (manual) setChecking(true);
    const healthy = await backendApiService.checkHealth();
    if (id !== request.current) return;
    dispatch(setBackendStatus(healthy));
    if (!healthy) {
      needsTools.current = true;
      dispatch(setBackendTools([]));
    } else if (manual || needsTools.current) {
      const tools = await backendApiService.fetchTools();
      if (id !== request.current) return;
      needsTools.current = !tools?.length;
      if (tools) dispatch(setBackendTools(tools));
    }
    setChecking(false);
  }, [dispatch]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), HEALTH_CHECK_INTERVAL_MS);
    return () => {
      request.current = undefined;
      clearInterval(timer);
    };
  }, [check]);

  return { checking, retry: () => void check(true) };
}
