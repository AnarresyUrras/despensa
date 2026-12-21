import { useAppLocale } from '../../i18n/appLocale.js';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { readCookingCompletion } from '../recipes/cookingYield.js';
import '../freezer/cookingFreezerDialog.css';
import './cookingCompletionDialog.css';

export function CookingCompletionDialog({ mealName, servings, requiresYield, requiresFrozen, unifiedPortions = false, disabled, onClose, onConfirm, t: translator }) {
  const { t } = useAppLocale(translator);
  const [total, setTotal] = useState(String(servings ?? 4));
  const [medium, setMedium] = useState(String(requiresYield ? servings : requiresFrozen ? 4 : 0));
  const [small, setSmall] = useState('0');
  const dialogRef = useRef(null);
  const firstRef = useRef(null);
  const parsed = readCookingCompletion({ cookedServings: total, medium, small: unifiedPortions ? 0 : small }, { requiresYield, requiresFrozen });

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    firstRef.current?.focus();
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return <dialog ref={dialogRef} className="card cooking-freezer-dialog cooking-completion-dialog"
    aria-labelledby="cooking-completion-title" aria-modal="true"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id="cooking-completion-title">{t('recipes.completion.heading')}</h2>
    <p>{mealName}</p>
    <form onSubmit={event => { event.preventDefault(); if (parsed && !disabled) onConfirm(parsed); }}>
      {requiresYield && <label className="cooking-completion-field">
        {t('recipes.completion.cooked')}
        <small>{t('recipes.completion.includingEaten')}</small>
        <input ref={firstRef} type="number" inputMode="numeric" min="1" step="1" required
          value={total} disabled={disabled} onChange={event => setTotal(event.target.value)}/>
      </label>}
      <fieldset>
        <legend>{t('recipes.completion.toFreeze')}</legend>
        <label className="cooking-completion-field">
          {t(unifiedPortions ? 'recipes.completion.frozenCount' : 'recipes.completion.medium')}
          <input ref={!requiresYield ? firstRef : undefined} type="number" inputMode="numeric" min="0" step="1" required
            value={medium} disabled={disabled} onChange={event => setMedium(event.target.value)}/>
        </label>
        {!unifiedPortions && <label className="cooking-completion-field">
          {t('recipes.completion.small')}
          <input type="number" inputMode="numeric" min="0" step="1" required
            value={small} disabled={disabled} onChange={event => setSmall(event.target.value)}/>
        </label>}
      </fieldset>
      {!parsed && <p role="status" className="muted">{requiresFrozen ? t('recipes.completion.invalidFrozen') : t('recipes.completion.invalid')}</p>}
      <div className="cooking-freezer-actions">
        <Button type="button" variant="secondary" onClick={onClose}>{t('common.actions.cancel')}</Button>
        <Button type="submit" disabled={disabled || !parsed}>{parsed && parsed.medium + parsed.small === 0 ? t('recipes.completion.save') : t('recipes.cook.next')}</Button>
      </div>
    </form>
  </dialog>;
}
