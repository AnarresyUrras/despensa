import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StockPackageFields } from '../../src/features/inventory/StockPackageFields.jsx';

function Harness({ initial, showRemaining = true }) {
  const [values, setValues] = useState(initial);

  return (
    <StockPackageFields
      values={values}
      onChange={setValues}
      showRemaining={showRemaining}
    />
  );
}

describe('RECIPE-03: accessible stock package fields', () => {
  test('shows existing package metadata', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '0'
    }}/>);

    expect(screen.getByLabelText('Füllmenge').value)
      .toBe('500');

    expect(screen.getByLabelText('Füllmengeneinheit').value)
      .toBe('g');
  });

  test('supports missing package metadata', () => {
    render(<Harness initial={{ opened: '0' }}/>);

    expect(screen.getByLabelText('Füllmenge').value)
      .toBe('');

    expect(screen.getByLabelText('Füllmengeneinheit').value)
      .toBe('');
  });

  test('allows correcting the package size', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '0'
    }}/>);

    const field = screen.getByLabelText('Füllmenge');

    fireEvent.change(field, {
      target: { value: '1000' }
    });

    expect(field.value).toBe('1000');
  });

  test('allows changing the package unit', () => {
    render(<Harness initial={{
      packSize: '400',
      packUnit: 'g',
      opened: '0'
    }}/>);

    const field = screen.getByLabelText('Füllmengeneinheit');

    fireEvent.change(field, {
      target: { value: 'ml' }
    });

    expect(field.value).toBe('ml');
  });

  test('does not show remaining quantity for closed stock', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '0'
    }}/>);

    expect(screen.queryByLabelText('Restmenge (%)'))
      .toBeNull();
  });

  test('shows remaining percentage for opened stock', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '1',
      remainingPercent: '33'
    }}/>);

    expect(screen.getByLabelText('Restmenge (%)').value)
      .toBe('33');
  });

  test('does not assume unknown remaining quantity', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '1'
    }}/>);

    expect(screen.getByLabelText('Restmenge (%)').value)
      .toBe('');
  });

  test('allows updating the remaining percentage', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '1',
      remainingPercent: '33'
    }}/>);

    const field = screen.getByLabelText('Restmenge (%)');

    fireEvent.change(field, {
      target: { value: '50' }
    });

    expect(field.value).toBe('50');
  });

  test('provides percentage limits and accessible help', () => {
    render(<Harness initial={{
      packSize: '500',
      packUnit: 'g',
      opened: '2'
    }}/>);

    const field = screen.getByLabelText('Restmenge (%)');

    expect(field.min).toBe('0');
    expect(field.max).toBe('100');

    const hint = document.getElementById(
      field.getAttribute('aria-describedby')
    );

    expect(hint.textContent).toContain(
      'aller geöffneten Packungen'
    );
  });

  test('supports scan review without remaining percentage', () => {
    render(<Harness
      initial={{
        packSize: '500',
        packUnit: 'g',
        opened: '1'
      }}
      showRemaining={false}
    />);

    expect(screen.queryByLabelText('Restmenge (%)'))
      .toBeNull();

    expect(screen.getByLabelText('Füllmenge').value)
      .toBe('500');
  });

  test('does not introduce a drained weight field', () => {
    render(<Harness initial={{ opened: '1' }}/>);

    expect(screen.queryByLabelText(/Abtropfgewicht/i))
      .toBeNull();
  });
});
