import { test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MasterDataEditor } from '../../src/features/household/MasterDataEditor.jsx';
test('creates a product with no physical stock fields', () => {
  const send = vi.fn();
  render(<MasterDataEditor kind="product" editable send={send}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Produkt anlegen' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Beans' } });
  fireEvent.change(screen.getByLabelText('Einheit'), { target: { value: 'Dosen' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(send).toHaveBeenCalledWith({ type: 'master', payload: { kind: 'product', id: null, changes: { name: 'Beans', unit: 'Dosen', min: 0, ean: '' } } });
});
test('edits recipe text without replacing attachments or untouched ingredients', () => {
  const send = vi.fn();
  render(<MasterDataEditor kind="recipe" record={{ id: 'r', name: 'Soup', photoPath: 'photo', pdfPath: 'pdf', ingredients: [{ productId: 'rice', name: 'Rice', qty: 2 }] }} editable send={send}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Rezept bearbeiten' }));
  fireEvent.change(screen.getByLabelText('Anleitung'), { target: { value: 'Cook slowly' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(send).toHaveBeenCalledWith({ type: 'master', payload: { kind: 'recipe', id: 'r', changes: { recipeText: 'Cook slowly' } } });
});
test('removes only the selected attachment reference', () => {
  const send = vi.fn();
  render(<MasterDataEditor kind="recipe" record={{ id: 'r', name: 'Soup', photoPath: 'photo', pdfPath: 'pdf', ingredients: [] }} editable send={send}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Rezept bearbeiten' }));
  fireEvent.click(screen.getByLabelText('Foto entfernen'));
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(send).toHaveBeenCalledWith({ type: 'master', payload: { kind: 'recipe', id: 'r', changes: {} }, fileEdits: { removePhoto: true } });
});
