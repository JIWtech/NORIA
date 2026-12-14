import { useEffect, useRef, useState } from 'react';
import { getAuthClient } from '../../../services/auth/authService.js';
import { loadDashboardPeriodMetrics } from '../../../services/dashboard/dashboardMetricsReads.js';
import { getPeriodQuery } from '../utils/activityData.js';

// Com mensagens chegando em tempo real, refaz a consulta no máximo uma vez a cada 15 s.
const REFRESH_DELAY_MS = 15000;

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

// Números do período escolhido. O início do período e os horários usam o fuso do navegador, como o resto do painel.
export function useDashboardPeriodMetrics({ tenantSlug, period, refreshSignal }) {
  const [result, setResult] = useState({ key: '', data: null, error: null });
  const [refreshTick, setRefreshTick] = useState(0);
  const lastSignalRef = useRef(refreshSignal);
  const timerRef = useRef(null);
  const key = `${tenantSlug || ''}|${period}`;

  useEffect(() => {
    if (!tenantSlug) return undefined;
    let active = true;
    loadDashboardPeriodMetrics(getAuthClient(), { tenantSlug, timeZone: browserTimeZone(), ...getPeriodQuery(period) })
      .then((data) => {
        if (active) setResult({ key, data, error: null });
      })
      .catch((error) => {
        // Falha numa atualização de fundo mantém na tela os números que já estavam lá.
        if (active) setResult((previous) => (previous.key === key && previous.data ? previous : { key, data: null, error }));
      });
    return () => {
      active = false;
    };
  }, [tenantSlug, period, key, refreshTick]);

  useEffect(() => {
    if (lastSignalRef.current === refreshSignal || timerRef.current) return;
    lastSignalRef.current = refreshSignal;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setRefreshTick((tick) => tick + 1);
    }, REFRESH_DELAY_MS);
  }, [refreshSignal]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const settled = result.key === key;
  return {
    loading: Boolean(tenantSlug) && !settled,
    data: settled ? result.data : null,
    error: settled ? result.error : null,
  };
}
