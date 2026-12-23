import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CookPicker } from '../../src/features/meal-planning/CookPicker.jsx';
import { extractRecipePdfText } from '../../src/features/recipes/import/recipePdfText.js';

vi.mock('../../src/features/recipes/import/recipePdfText.js', () => ({ extractRecipePdfText: vi.fn() }));
const source = 'Soup\nIngredients for 4 servings\n500 g tomatoes\nInstructions\n1. Chop.\n2. Cook.';
const result = { text: source, status: 'text', pages: [] };
const button = name => screen.getByRole('button', { name, exact: true });
const nameInput = () => screen.getByLabelText('Name des Rezepts', { exact: true });
function setup({ stock = [], storageVersion = 1 } = {}) {
  const onCreate = vi.fn(async () => 'new-recipe');
  const onPick = vi.fn();
  const rendered = render(<CookPicker slot={1} meals={[]} stock={stock} storageVersion={storageVersion} fileUrls={{}} onCreate={onCreate}
    onPick={onPick} onClose={vi.fn()} structuredRecipeEditing/>);
  fireEvent.click(button('Neues Rezept'));
  return { ...rendered, onCreate, onPick };
}
function upload(name = 'soup.pdf') {
  const pdf = new File(['%PDF-fake'], name, { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('PDF (optional)', { exact: true }), { target: { files: [pdf] } });
  return pdf;
}

beforeEach(() => { vi.mocked(extractRecipePdfText).mockReset(); });

describe('RECIPE-02: PDF upload in the new recipe form', () => {
  test('automatically analyzes the PDF, then allows editing and explicit confirmation', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    const { onCreate, onPick } = setup();
    const photo = new File(['photo'], 'dish.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Foto (optional)'), { target: { files: [photo] } });
    const pdf = upload();
    await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' });
    expect(onCreate).not.toHaveBeenCalled();
    expect(button('Rezept speichern und wählen').disabled).toBe(true);
    fireEvent.click(button('Erkannte Rezeptdaten übernehmen'));
    expect(nameInput().value).toBe('Soup');
    expect(screen.getByLabelText('Rezept ergibt (Portionen)').value).toBe('4');
    expect(screen.getByLabelText('Rezeptzutat 1').value).toBe('tomatoes');
    fireEvent.change(screen.getByLabelText('Schritt 1', { exact: true }), { target: { value: 'Wash and chop.' } });
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('new-recipe'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Soup', pdf, photo, recipeText: source,
      ingredients: [], recipeDetails: { recipeServings: '4', recipeIngredients: [{ name: 'tomatoes', qty: '500', unit: 'g' }], recipeSteps: ['Wash and chop.', 'Cook.'] } }));
  });
  test('automatically assigns the unique normalized product identity when accepting an imported ingredient from the cooking picker', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    const stockId = 'stock-fixture', productId = 'product-00000000-0000-4000-8000-000000000001';
    const { onCreate } = setup({ storageVersion: 2, stock: [{ id: stockId, productId, name: 'tomatoes', location: 'Schrank 1', packSize: 500, packUnit: 'g' }] });
    fireEvent.click(screen.getByLabelText('Neu / zum Ausprobieren'));
    fireEvent.change(screen.getByLabelText('Einfrierbar'), {target:{value:'no'}});
    upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    expect(screen.getByLabelText('Vorratsprodukt 1', { exact: true }).value).toBe(stockId);
    expect(screen.getByLabelText('Zuordnung wiederverwenden 1').checked).toBe(true);
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate.mock.calls[0][0]).toMatchObject({recipeToTry:true,recipeFreezable:false});
    const ingredient = onCreate.mock.calls[0][0].recipeDetails.recipeIngredients[0];
    expect(ingredient).toMatchObject({ name: 'tomatoes', stockId, productId, reuseMapping: true });
    expect(ingredient.catalogProductId).toBeFalsy();
  });

  test('does not replace a manually entered name or draft until the user accepts', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    setup();
    fireEvent.change(nameInput(), { target: { value: 'My title' } });
    fireEvent.click(button('Schritt hinzufügen'));
    fireEvent.change(screen.getByLabelText('Schritt 1', { exact: true }), { target: { value: 'Manual step' } });
    upload();
    await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' });
    expect(screen.getByLabelText('Schritt 1', { exact: true }).value).toBe('Manual step');
    fireEvent.click(button('Erkannte Rezeptdaten übernehmen'));
    expect(nameInput().value).toBe('My title');
    expect(screen.getByLabelText('Schritt 1', { exact: true }).value).toBe('Chop.');
  });
  test('blocks save while reading, then allows explicit fallback for scanned PDFs', async () => {
    let finish;
    vi.mocked(extractRecipePdfText).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const { onCreate } = setup();
    fireEvent.change(nameInput(), { target: { value: 'Scanned recipe' } });
    upload();
    expect(button('Rezept speichern und wählen').disabled).toBe(true);
    fireEvent.submit(nameInput().closest('form'));
    expect(onCreate).not.toHaveBeenCalled();
    finish({ text: '', status: 'no-text', pages: [] });
    await screen.findByText(/kein lesbarer Text/i);
    fireEvent.click(button('Ohne Übernahme fortfahren'));
    expect(button('Rezept speichern und wählen').disabled).toBe(false);
  });
  test('keeps the approved recipe, photo and PDF after a failed save and retries the same data', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    const { onCreate, onPick } = setup();
    onCreate.mockResolvedValueOnce(null);
    const photo = new File(['photo'], 'dish.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Foto (optional)'), { target: { files: [photo] } });
    const pdf = upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    fireEvent.change(screen.getByLabelText('Schritt 1', { exact: true }), { target: { value: 'Corrected.' } });
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(button('Rezept speichern und wählen').disabled).toBe(false));
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Schritt 1', { exact: true }).value).toBe('Corrected.');
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('new-recipe'));
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate.mock.calls[0][0]).toEqual(onCreate.mock.calls[1][0]);
    expect(onCreate.mock.calls[1][0]).toMatchObject({ photo, pdf });
    expect(extractRecipePdfText).toHaveBeenCalledTimes(1);
  });
  test('recovers from an unexpectedly rejected save without discarding the draft', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    const { onCreate, onPick } = setup();
    onCreate.mockRejectedValueOnce(new Error('Fictional request error'));
    upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    fireEvent.click(button('Rezept speichern und wählen'));
    await screen.findByText('Rezept konnte nicht gespeichert werden. Bitte erneut versuchen.');
    expect(button('Rezept speichern und wählen').disabled).toBe(false);
    expect(nameInput().value).toBe('Soup');
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('new-recipe'));
    expect(onCreate).toHaveBeenCalledTimes(2);
  });
  test('clears previously accepted PDF data when replacing a file and skipping the new import', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValueOnce(result).mockResolvedValueOnce({ text: '', status: 'no-text', pages: [] });
    const { onCreate } = setup();
    upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    const replacement = upload('replacement.pdf');
    await screen.findByText(/kein lesbarer Text/i);
    expect(nameInput().value).toBe('');
    expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
    expect(screen.queryByLabelText('Schritt 1', { exact: true })).toBeNull();
    expect(screen.getByLabelText('Rezept ergibt (Portionen)').value).toBe('');
    fireEvent.change(nameInput(), { target: { value: 'New manual recipe' } });
    fireEvent.click(button('Ohne Übernahme fortfahren'));
    fireEvent.click(button('Rezept speichern und wählen'));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    const saved = onCreate.mock.calls[0][0];
    expect(saved.pdf).toBe(replacement);
    expect(saved.recipeText).toBeUndefined();
    expect(saved.recipeDetails).toBeUndefined();
  });
  test('preserves a user-edited title when removing the accepted PDF', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    setup();
    upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    fireEvent.change(nameInput(), { target: { value: 'Manual title' } });
    fireEvent.change(screen.getByLabelText('PDF (optional)', { exact: true }), { target: { files: [] } });
    expect(nameInput().value).toBe('Manual title');
    expect(screen.queryByLabelText('Rezeptzutat 1')).toBeNull();
  });
  test('rescales quantities on serving changes, including clearing and restoring the original yield', async () => {
    vi.mocked(extractRecipePdfText).mockResolvedValue(result);
    const { onCreate } = setup();
    upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Erkannte Rezeptdaten übernehmen' }));
    const servings = screen.getByLabelText('Rezept ergibt (Portionen)');
    const amount = screen.getByLabelText('Menge der Rezeptzutat 1');
    fireEvent.change(servings, { target: { value: '' } });
    expect(amount.value).toBe('500');
    fireEvent.change(servings, { target: { value: '6' } });
    expect(amount.value).toBe('750');
    fireEvent.change(servings, { target: { value: '3' } });
    expect(amount.value).toBe('375');
    fireEvent.change(servings, { target: { value: '4' } });
    expect(amount.value).toBe('500');
    fireEvent.change(amount, { target: { value: '600' } });
    fireEvent.change(servings, { target: { value: '8' } });
    expect(amount.value).toBe('1200');
    expect(onCreate).not.toHaveBeenCalled();
  });
  test('unmount aborts a pending import without saving', () => {
    let signal;
    vi.mocked(extractRecipePdfText).mockImplementation((_, options) => { signal = options.signal; return new Promise(() => {}); });
    const { onCreate, unmount } = setup();
    upload();
    unmount();
    expect(signal.aborted).toBe(true);
    expect(onCreate).not.toHaveBeenCalled();
  });
});
