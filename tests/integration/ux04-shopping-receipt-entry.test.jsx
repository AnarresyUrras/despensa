import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ShoppingReceiptEntry } from '../../src/features/shopping/ShoppingReceiptEntry.jsx';

const trigger = () => within(screen.getByRole('region', { name: 'Einkauf erfassen' }))
  .getByRole('button', { name: 'Kassenbon scannen' });

describe('UX-04 shopping receipt entry', () => {
  it('exposes an accessible native button and forwards the original click event', () => {
    const onScanReceipt = vi.fn(event => expect(event.currentTarget).toBe(trigger()));
    render(<ShoppingReceiptEntry onScanReceipt={onScanReceipt}/>);
    expect(trigger().type).toBe('button');
    fireEvent.click(trigger());
    expect(onScanReceipt).toHaveBeenCalledTimes(1);
  });

  it('cannot open receipt capture while disabled', () => {
    const onScanReceipt = vi.fn();
    const { rerender } = render(<ShoppingReceiptEntry disabled onScanReceipt={onScanReceipt}/>);
    expect(trigger().disabled).toBe(true);
    fireEvent.click(trigger());
    expect(onScanReceipt).not.toHaveBeenCalled();
    rerender(<ShoppingReceiptEntry disabled={false} onScanReceipt={onScanReceipt}/>);
    expect(trigger().disabled).toBe(false);
    fireEvent.click(trigger());
    expect(onScanReceipt).toHaveBeenCalledTimes(1);
  });
});
