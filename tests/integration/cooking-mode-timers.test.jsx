import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { CookingTimers, remainingTime } from '../../src/features/cooking-mode/CookingTimers.jsx';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('COOK-01: independent cooking timers', () => {
  test('calculates remaining time from deadlines and clamps expiry', () => {
    expect(remainingTime({ deadline: 10000, remaining: 60000 }, 7000)).toBe(3000);
    expect(remainingTime({ deadline: 10000, remaining: 60000 }, 20000)).toBe(0);
    expect(remainingTime({ deadline: null, remaining: 3000 }, 20000)).toBe(3000);
  });

  test('pauses and resumes a timer from its visible card without opening the form', () => {
    vi.useFakeTimers();
    render(<CookingTimers/>);
    const toggle = () => screen.getByRole('button', { name: /^Timer(?: ·|$)/ });
    fireEvent.click(toggle());
    fireEvent.change(screen.getByLabelText('Minuten'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Timer hinzufügen' }));
    act(() => vi.advanceTimersByTime(10000));
    fireEvent.click(screen.getByRole('button', { name: 'Timer 1: Pause' }));
    expect(within(screen.getByRole('group', { name: 'Timer 1' })).getByRole('timer').textContent).toBe('0:50');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    act(() => vi.advanceTimersByTime(10000));
    expect(within(screen.getByRole('group', { name: 'Timer 1' })).getByRole('timer').textContent).toBe('0:50');

    fireEvent.click(screen.getByRole('button', { name: 'Timer 1: Start' }));
    act(() => vi.advanceTimersByTime(1000));
    expect(within(screen.getByRole('group', { name: 'Timer 1' })).getByRole('timer').textContent).toBe('0:49');
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Timer 1: Pause' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(49000));
    expect(screen.getByRole('button', { name: 'Timer 1: Start' }).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Zeit abgelaufen!');
  });

  test('keeps a paused timer visible while another timer continues', () => {
    vi.useFakeTimers();
    render(<CookingTimers/>);
    const toggle = () => screen.getByRole('button', { name: /^Timer(?: ·|$)/ });
    const add = (name, minutes) => {
      fireEvent.click(toggle());
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
      fireEvent.change(screen.getByLabelText('Minuten'), { target: { value: minutes } });
      fireEvent.click(screen.getByRole('button', { name: 'Timer hinzufügen' }));
    };
    add('Bohnen', '1');
    add('Reis', '2');
    act(() => vi.advanceTimersByTime(10000));
    fireEvent.click(screen.getByRole('button', { name: 'Bohnen: Pause' }));
    act(() => vi.advanceTimersByTime(20000));
    expect(within(screen.getByRole('group', { name: 'Bohnen' })).getByRole('timer').textContent).toBe('0:50');
    expect(screen.getByRole('button', { name: 'Bohnen: Start' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bohnen: Start' }));
    fireEvent.click(toggle());
    expect(within(screen.getByRole('group', { name: 'Reis' })).getByRole('timer').textContent).toBe('1:30');
    expect(within(screen.getByRole('group', { name: 'Bohnen' })).getByRole('timer').textContent).toBe('0:50');
  });

  test('starts, pauses, resets and completes independent named timers', () => {
    vi.useFakeTimers();
    render(<CookingTimers/>);
    const toggle = () => screen.getByRole('button', { name: /^Timer(?: ·|$)/ });
    const add = name => {
      fireEvent.click(toggle());
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
      fireEvent.change(screen.getByLabelText('Minuten'), { target: { value: '1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Timer hinzufügen' }));
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByLabelText('Name')).toBeNull();
      expect(within(screen.getByRole('group', { name })).getByRole('timer').textContent).toBe('1:00');
    };
    add('Bohnen');
    add('Reis');
    act(() => vi.advanceTimersByTime(1000));
    expect(within(screen.getByRole('group', { name: 'Bohnen' })).getByRole('timer').textContent).toBe('0:59');
    expect(within(screen.getByRole('group', { name: 'Reis' })).getByRole('timer').textContent).toBe('0:59');
    fireEvent.click(toggle());
    const beans = within(screen.getByRole('group', { name: 'Bohnen' }));
    const rice = within(screen.getByRole('group', { name: 'Reis' }));
    expect(beans.getByRole('button', { name: 'Bohnen: Pause' })).toBeTruthy();
    expect(rice.getByRole('button', { name: 'Reis: Pause' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(9000));
    fireEvent.click(beans.getByRole('button', { name: 'Bohnen: Pause' }));
    act(() => vi.advanceTimersByTime(50000));
    expect(beans.getByRole('timer').textContent).toBe('0:50');
    expect(rice.getByRole('timer').textContent).toBe('0:00');
    expect(screen.getByRole('status').textContent).toContain('Reis: Zeit abgelaufen!');
    fireEvent.click(rice.getByRole('button', { name: 'Reis: Zurücksetzen' }));
    expect(rice.getByRole('timer').textContent).toBe('1:00');
    fireEvent.click(beans.getByRole('button', { name: 'Bohnen: Entfernen' }));
    expect(screen.queryByRole('group', { name: 'Bohnen' })).toBeNull();
  });
});

test('alarms repeat until stopped and are rearmed after reset', async () => {
  vi.useFakeTimers();
  const oscillator = { frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn() };
  const audio = { state: 'running', resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined), createOscillator: vi.fn(() => oscillator), createGain: () => ({ gain: {}, connect: vi.fn(), disconnect: vi.fn() }), currentTime: 0 };
  vi.stubGlobal('AudioContext', class { constructor() { return audio; } });
  const { unmount } = render(<CookingTimers/>);
  fireEvent.click(screen.getByRole('button', { name: 'Timer', exact: true }));
  fireEvent.change(screen.getByLabelText('Minuten'), { target: { value: '1' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Timer hinzufügen' })));
  expect(audio.resume).toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(60000));
  expect(oscillator.start).toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1500));
  expect(oscillator.start.mock.calls.length).toBeGreaterThan(1);
  fireEvent.click(screen.getByRole('button', { name: 'Stopp' }));
  const count = oscillator.start.mock.calls.length;
  act(() => vi.advanceTimersByTime(3000));
  expect(oscillator.start).toHaveBeenCalledTimes(count);
  fireEvent.click(screen.getByRole('button', { name: /^Timer(?: ·|$)/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Timer 1: Zurücksetzen' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Timer 1: Start' })));
  act(() => vi.advanceTimersByTime(60000));
  expect(oscillator.start.mock.calls.length).toBeGreaterThan(count);
  unmount();
  expect(audio.close).toHaveBeenCalled();
});


test('BUG-145: staggered timers remain visible and count down with the form closed', () => {
  vi.useFakeTimers();
  render(<CookingTimers/>);
  const toggle = () => screen.getByRole('button', { name: /^Timer(?: ·|$)/ });
  const add = (name, minutes) => {
    fireEvent.click(toggle());
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    fireEvent.change(screen.getByLabelText('Minuten'), { target: { value: minutes } });
    fireEvent.click(screen.getByRole('button', { name: 'Timer hinzufügen' }));
  };
  const time = name => within(screen.getByRole('group', { name })).getByRole('timer').textContent;
  add('Nudeln', '5');
  act(() => vi.advanceTimersByTime(20000));
  add('Pasta', '3');
  expect(screen.queryByLabelText('Name')).toBeNull();
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(time('Nudeln')).toBe('4:40');
  expect(time('Pasta')).toBe('3:00');
  act(() => vi.advanceTimersByTime(11000));
  expect(time('Nudeln')).toBe('4:29');
  expect(time('Pasta')).toBe('2:49');
  fireEvent.click(screen.getByRole('button', { name: 'Pasta: Pause' }));
  act(() => vi.advanceTimersByTime(10000));
  expect(time('Nudeln')).toBe('4:19');
  expect(time('Pasta')).toBe('2:49');
});
