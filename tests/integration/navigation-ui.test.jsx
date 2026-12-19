import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import { useNavigationUi } from '../../src/components/layout/useNavigationUi.js';

test('a same-household refresh clears transient navigation state but retains the tab', () => {
  const { result } = renderHook(useNavigationUi);
  act(() => {
    result.current.setTab('shopping');
    result.current.setSearch('fixture');
    result.current.setScanTarget('stock');
  });
  act(() => result.current.resetNavigationUi({ preserveTab: true }));
  expect(result.current).toMatchObject({ tab: 'shopping', search: '', scanTarget: null });
  act(() => result.current.resetNavigationUi());
  expect(result.current.tab).toBe('home');
});
