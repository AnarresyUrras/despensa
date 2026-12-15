import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useCookingWakeLock } from '../../src/features/cooking-mode/useCookingWakeLock.js';

function Harness() {
  const { status, enabled, toggle } = useCookingWakeLock();
  return <><button onClick={toggle} aria-pressed={enabled}>Toggle</button><output>{status}</output></>;
}

function sentinel() {
  const lock = new EventTarget();
  lock.released = false;
  lock.release = vi.fn(async () => {
    lock.released = true;
    lock.dispatchEvent(new Event('release'));
  });
  return lock;
}

const original = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
function install(request) {
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: request ? { request } : undefined });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
}
function visibility(value) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });
  document.dispatchEvent(new Event('visibilitychange'));
}
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(navigator, 'wakeLock', original);
  else Reflect.deleteProperty(navigator, 'wakeLock');
  if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
  else Reflect.deleteProperty(document, 'visibilityState');
});

describe('COOK-01: screen wake lock lifecycle', () => {
  test('requests a screen lock and releases it on disable and unmount', async () => {
    const first = sentinel();
    const second = sentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    install(request);
    const view = render(<Harness/>);
    await screen.findByText('active');
    expect(request).toHaveBeenCalledWith('screen');
    fireEvent.click(screen.getByRole('button'));
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(screen.getByText('off')).toBeTruthy();
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('active');
    view.unmount();
    expect(second.release).toHaveBeenCalledTimes(1);
  });

  test('releases when hidden and reacquires once on visibility', async () => {
    const first = sentinel();
    const second = sentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    install(request);
    render(<Harness/>);
    await screen.findByText('active');
    act(() => visibility('hidden'));
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(screen.getByText('released')).toBeTruthy();
    act(() => { visibility('visible'); visibility('visible'); });
    await screen.findByText('active');
    expect(request).toHaveBeenCalledTimes(2);
  });

  test('reports automatic revocation and retries when visible again', async () => {
    const first = sentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(sentinel());
    install(request);
    render(<Harness/>);
    await screen.findByText('active');
    await act(async () => { await first.release(); });
    expect(screen.getByText('released')).toBeTruthy();
    act(() => { visibility('hidden'); visibility('visible'); });
    await screen.findByText('active');
    expect(request).toHaveBeenCalledTimes(2);
  });

  test('releases a request resolving after disable without reporting active', async () => {
    const lock = sentinel();
    let resolve;
    const request = vi.fn(() => new Promise(done => { resolve = done; }));
    install(request);
    render(<Harness/>);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button'));
    await act(async () => resolve(lock));
    expect(lock.release).toHaveBeenCalledTimes(1);
    expect(screen.getByText('off')).toBeTruthy();
  });

  test('handles unsupported browsers and denied requests without claiming active', async () => {
    install(undefined);
    const view = render(<Harness/>);
    expect(screen.getByText('unsupported')).toBeTruthy();
    view.unmount();
    install(vi.fn().mockRejectedValue(new Error('Denied')));
    render(<Harness/>);
    await screen.findByText('unavailable');
    expect(screen.queryByText('active')).toBeNull();
  });
});
