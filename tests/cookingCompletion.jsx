import { fireEvent, screen, within } from '@testing-library/react';

export const cookingCompletion = () =>
  within(screen.getByRole('dialog', { name: 'Kochvorgang abschließen' }));

// Interact with the real app dialog, not the former native prompts.
export function fillCookingCompletion(medium, small, cookedServings) {
  const dialog = cookingCompletion();
  if (cookedServings !== undefined) {
    fireEvent.change(dialog.getByRole('spinbutton', { name: /Gekochte Portionen insgesamt/ }),
      { target: { value: String(cookedServings) } });
  }
  fireEvent.change(dialog.getByRole('spinbutton', { name: 'M-Portionen (normal)' }),
    { target: { value: String(medium) } });
  fireEvent.change(dialog.getByRole('spinbutton', { name: 'S-Portionen (klein)' }),
    { target: { value: String(small) } });
  fireEvent.click(dialog.getByRole('button', { name: Number(medium) + Number(small) === 0 ? 'Gekocht speichern' : 'Weiter' }));
}

export function cancelCookingCompletion() {
  fireEvent.click(cookingCompletion().getByRole('button', { name: 'Abbrechen' }));
}
