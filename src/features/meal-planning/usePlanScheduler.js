import { useEffect, useEffectEvent } from 'react';
import { today } from '../../utils/dates.js';

export function usePlanScheduler({
  cloudReady,
  todayStr,
  setTodayStr,
  processPlans
}) {
  const processLatestPlans = useEffectEvent(() => {
    processPlans();
  });

  // Refresh the current day and process overdue meal plans.
  useEffect(() => {
    const tick = () => {
      setTodayStr(today());
      processLatestPlans();
    };
    const t = setInterval(tick, 30000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [setTodayStr]);

  useEffect(() => {
    processLatestPlans();
  }, [cloudReady, todayStr]);
}
