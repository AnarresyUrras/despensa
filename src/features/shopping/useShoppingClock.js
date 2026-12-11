import { useEffect, useState } from 'react';
import { isShoppingDismissal } from './shoppingRequirements.js';

export function useShoppingClock(shopping) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const refresh = () => setNow(Date.now());

    const expiration = shopping
      .filter(isShoppingDismissal)
      .map(item => Number(item.dismissedUntil))
      .filter(value =>
        Number.isFinite(value) && value > now
      )
      .reduce(
        (earliest, value) => Math.min(earliest, value),
        Infinity
      );

    const timer = Number.isFinite(expiration)
      ? setTimeout(
          refresh,
          Math.min(
            2147483647,
            Math.max(0, expiration - Date.now())
          )
        )
      : null;

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };

    document.addEventListener(
      'visibilitychange', onVisibility
    );

    return () => {
      if (timer !== null) clearTimeout(timer);

      document.removeEventListener(
        'visibilitychange', onVisibility
      );
    };
  }, [shopping, now]);

  return now;
}
