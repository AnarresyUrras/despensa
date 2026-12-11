
import {
  describe,
  expect,
  test,
  vi
} from 'vitest';

import {
  act,
  render,
  renderHook,
  waitFor
} from '@testing-library/react';

import {
  usePlanScheduler
} from '../../src/features/meal-planning/usePlanScheduler.js';

import { useShoppingClock } from '../../src/features/shopping/useShoppingClock.js';

import {
  BarcodeScanner
} from '../../src/features/inventory/BarcodeScanner.jsx';

const camera = vi.hoisted(() => ({
  decode: vi.fn()
}));

vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    decodeFromConstraints(...args) {
      return camera.decode(...args);
    }
  }
}));

describe('ARCH-08: Plan scheduler lifecycle', () => {
  test('uses the latest processor without restarting the interval and cleans up on unmount', () => {
    vi.useFakeTimers();

    const initialProcessor = vi.fn();
    const latestProcessor = vi.fn();
    const setTodayStr = vi.fn();

    let cleanup;

    try {
      const { rerender, unmount } = renderHook(
        props => usePlanScheduler(props),
        {
          initialProps: {
            cloudReady: true,
            todayStr: '2026-01-01',
            setTodayStr,
            processPlans: initialProcessor
          }
        }
      );

      cleanup = unmount;

      expect(initialProcessor)
        .toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(15000);
      });

      rerender({
        cloudReady: true,
        todayStr: '2026-01-01',
        setTodayStr,
        processPlans: latestProcessor
      });

      expect(latestProcessor)
        .not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(15000);
      });

      expect(latestProcessor)
        .toHaveBeenCalledTimes(1);

      expect(initialProcessor)
        .toHaveBeenCalledTimes(1);

      expect(setTodayStr)
        .toHaveBeenCalledTimes(1);

      unmount();
      cleanup = undefined;

      act(() => {
        vi.advanceTimersByTime(60000);
      });

      expect(latestProcessor)
        .toHaveBeenCalledTimes(1);
    } finally {
      cleanup?.();
      vi.useRealTimers();
    }
  });

  test('processes plans when cloud readiness or the current day changes', () => {
    const processPlans = vi.fn();

    const props = {
      cloudReady: false,
      todayStr: '2026-01-01',
      setTodayStr: vi.fn(),
      processPlans
    };

    const { rerender } = renderHook(
      values => usePlanScheduler(values),
      { initialProps: props }
    );

    expect(processPlans)
      .toHaveBeenCalledTimes(1);

    rerender({
      ...props,
      cloudReady: true
    });

    expect(processPlans)
      .toHaveBeenCalledTimes(2);

    rerender({
      ...props,
      cloudReady: true,
      todayStr: '2026-01-02'
    });

    expect(processPlans)
      .toHaveBeenCalledTimes(3);
  });

  test('refreshes only when visibility becomes visible and removes the listener', () => {
    const processPlans = vi.fn();
    const setTodayStr = vi.fn();

    const visibility = vi.spyOn(
      document,
      'visibilityState',
      'get'
    );

    let cleanup;

    try {
      const { unmount } = renderHook(() =>
        usePlanScheduler({
          cloudReady: true,
          todayStr: '2026-01-01',
          setTodayStr,
          processPlans
        })
      );

      cleanup = unmount;

      visibility.mockReturnValue('hidden');

      act(() => {
        document.dispatchEvent(
          new Event('visibilitychange')
        );
      });

      expect(processPlans)
        .toHaveBeenCalledTimes(1);

      visibility.mockReturnValue('visible');

      act(() => {
        document.dispatchEvent(
          new Event('visibilitychange')
        );
      });

      expect(processPlans)
        .toHaveBeenCalledTimes(2);

      expect(setTodayStr)
        .toHaveBeenCalledTimes(1);

      unmount();
      cleanup = undefined;

      act(() => {
        document.dispatchEvent(
          new Event('visibilitychange')
        );
      });

      expect(processPlans)
        .toHaveBeenCalledTimes(2);
    } finally {
      cleanup?.();
      visibility.mockRestore();
    }
  });
});

describe('ARCH-08: Camera effect lifecycle', () => {
  test('uses the latest detection callback without restarting the camera or publishing duplicate detections', async () => {
    camera.decode.mockReset();

    const stop = vi.fn();

    camera.decode.mockResolvedValue({
      stop
    });

    const firstDetect = vi.fn();
    const latestDetect = vi.fn();
    const onClose = vi.fn();

    const { rerender, unmount } = render(
      <BarcodeScanner
        onDetect={firstDetect}
        onClose={onClose}
      />
    );

    await waitFor(() => {
      expect(camera.decode)
        .toHaveBeenCalledTimes(1);
    });

    await act(async () => {});

    const detect =
      camera.decode.mock.calls[0][2];

    rerender(
      <BarcodeScanner
        onDetect={latestDetect}
        onClose={onClose}
      />
    );

    expect(camera.decode)
      .toHaveBeenCalledTimes(1);

    act(() => {
      detect({
        getText: () => '1234567890123'
      });

      detect({
        getText: () => '9999999999999'
      });
    });

    expect(firstDetect)
      .not.toHaveBeenCalled();

    expect(latestDetect)
      .toHaveBeenCalledExactlyOnceWith(
        '1234567890123'
      );

    expect(stop).toHaveBeenCalledTimes(1);

    unmount();

    act(() => {
      detect({
        getText: () => '1111111111111'
      });
    });

    expect(latestDetect)
      .toHaveBeenCalledTimes(1);
  });
});


describe('BUG-01: Shopping clock lifecycle', () => {
  test('refreshes at the next expiration and cleans up its timer', () => {
    vi.useFakeTimers();

    const initial = Date.parse('2026-01-01T10:00:00Z');

    vi.setSystemTime(initial);

    const decisions = [
      {
        id: 'dismiss:auto:s1',
        dismissalFor: 'auto:s1',
        dismissedUntil: initial + 1000
      },
      {
        id: 'dismiss:auto:s2',
        dismissalFor: 'auto:s2',
        dismissedUntil: initial + 3000
      }
    ];

    let cleanup;

    try {
      const { result, unmount } = renderHook(
        () => useShoppingClock(decisions)
      );

      cleanup = unmount;

      expect(result.current).toBe(initial);
      expect(vi.getTimerCount()).toBe(1);

      act(() => vi.advanceTimersByTime(999));

      expect(result.current).toBe(initial);

      act(() => vi.advanceTimersByTime(1));

      expect(result.current).toBe(initial + 1000);
      expect(vi.getTimerCount()).toBe(1);

      unmount();
      cleanup = undefined;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      cleanup?.();
      vi.useRealTimers();
    }
  });
});
