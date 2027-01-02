import { alphabeticalOrder } from '../../utils/alphabetical.js';
import { useAppLocale } from '../../i18n/appLocale.js';
import { useId, useRef, useState } from 'react';
import { Check, Plus, Snowflake, X } from 'lucide-react';
import { ModalSurface } from '../../components/ui/ModalSurface.jsx';
import { IconButton } from '../../components/ui/Button.jsx';
import { badgeStyle } from '../../components/ui/presentation.js';
import { IngredientsEditor } from '../recipes/IngredientsEditor.jsx';
import { StructuredRecipeEditor } from '../recipes/StructuredRecipeEditor.jsx';
import { prepareImportedRecipeDetails } from '../recipes/automaticIngredientReferences.js';
import { createRecipeDetailsDraft } from '../recipes/recipeDetails.js';
import { useRecipePdfImport } from '../recipes/import/useRecipePdfImport.js';
import { RecipePdfReview } from '../recipes/import/RecipePdfReview.jsx';

export function CookPicker({ slot, current, meals, stock, fileUrls, onPick, onCreate, onClose, getReturnFocus, message, saving, storageVersion = 1, structuredRecipeEditing = false, t: translator, formats: formatters }) {
  const { t, formats } = useAppLocale(translator, formatters);
  const titleId = useId();
  const [mode, setMode] = useState('pick'); // 'pick' | 'new'
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [form, setForm] = useState({ name: '', recipeUrl: '' });
  const [photo, setPhoto] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [ings, setIngs] = useState([]);
  const pdfImport = useRecipePdfImport();
  const importedTitle = useRef(null);

  function selectPdf(file) {
    if (file === pdf) return;
    setPdf(file);
    const previousTitle = importedTitle.current;
    importedTitle.current = null;
    setForm(previous => {
      if (!previous.recipeText) return previous;
      const next = { ...previous };
      delete next.recipeText;
      delete next.recipeDetails;
      if (previousTitle !== null && next.name === previousTitle) next.name = '';
      return next;
    });
    if (structuredRecipeEditing) pdfImport.select(file);
  }

  function acceptPdf() {
    const result = pdfImport.accept();
    if (!result) return;
    importedTitle.current = form.name.trim() ? null : result.titleCandidate;
    setForm(previous => ({ ...previous, name: previous.name.trim() ? previous.name : result.titleCandidate,
      recipeDetails: prepareImportedRecipeDetails(result.draft, previous.recipeDetails, stock, meals, storageVersion), recipeText: result.sourceText }));
  }

  const list = [...meals]
    .filter(m => m.name.toLowerCase().includes(q.toLowerCase()))
    .sort(alphabeticalOrder(formats.locale));

  const submit = async e => {
    e.preventDefault();
    if (!form.name.trim() || busy || saving || (structuredRecipeEditing && pdfImport.blocked)) return;
    setSaveError('');
    setBusy(true);
    let id;
    try {
      id = await onCreate({ ...(storageVersion === 2 ? { recipeToTry: false, recipeFreezable: null } : {}), ...form, photo, pdf, ingredients: ings });
    } catch {
      // Preserve the approved draft and selected files if the request rejects.
      setSaveError(t('recipes.editor.saveFailed'));
      return;
    } finally {
      setBusy(false);
    }
    if (id) {
      setMode('pick');
      setForm({ name: '', recipeUrl: '' });
      setPhoto(null);
      selectPdf(null);
      setIngs([]);
      onPick(id);
    }
  };

  return (
    <ModalSurface labelledBy={titleId} onClose={onClose} closeDisabled={busy || saving} getReturnFocus={getReturnFocus}
      style={{ '--modal-width': '560px' }}>
        <div className="modal-heading">
          <h2 id={titleId}>{t('recipes.weekly.pickerTitle', { slot: formats.formatNumber(slot, { useGrouping: false }) })}</h2>
          <IconButton data-modal-initial-focus label={t('recipes.weekly.closePicker')} disabled={busy || saving} onClick={onClose}>
            <X size={18} aria-hidden="true"/>
          </IconButton>
        </div>

        {message && <p className="notice" role="status">{message}</p>}
        {saveError && <p className="notice" role="alert">{saveError}</p>}
        <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
          <button
            type="button"
            className={mode === 'pick' ? 'primary' : 'secondary'}
            aria-pressed={mode === 'pick'}
            disabled={busy || saving} onClick={() => setMode('pick')}
          >
            Vorhandenes Rezept
          </button>
          <button
            type="button"
            className={mode === 'new' ? 'primary' : 'secondary'}
            aria-pressed={mode === 'new'}
            disabled={busy || saving} onClick={() => setMode('new')}
          >
            <Plus size={15}/> Neues Rezept
          </button>
        </div>

        {mode === 'pick' && (
          <>
            <input
              placeholder={t('recipes.library.search')}
              aria-label={t('recipes.library.search')}
              value={q}
              onChange={e => setQ(e.target.value)}
              style={{ marginBottom: 8 }}
            />

            {!list.length && <p className="muted">Keine Rezepte gefunden.</p>}

            {list.map(m => {
              const url = fileUrls[m.photoPath];
              const n = Array.isArray(m.recipeIngredients) && m.recipeIngredients.length > 0
                ? m.recipeIngredients.length
                : (m.ingredients || []).length;
              const on = current?.mealId === m.id;
              return (
                <button
                  type="button"
                  key={m.id}
                  disabled={busy || saving} onClick={() => onPick(m.id)}
                  style={{
                    display: 'flex', gap: 10, alignItems: 'center', width: '100%',
                    textAlign: 'left', padding: 8, marginBottom: 6, borderRadius: 10,
                    cursor: 'pointer', color: 'inherit',
                    border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-control-border)',
                    background: on ? 'var(--color-selected)' : 'var(--color-surface)'
                  }}
                >
                  {url
                    ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }}/>
                    : <Snowflake size={26}/>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{m.name}</b>
                    <small style={{ display: 'block' }}>
                      {m.category ? m.category + ' · ' : ''}
                      {m.portions > 0 ? `${m.portions} Portionen im Gefrierschrank` : 'nicht im Gefrierschrank'}
                    </small>
                  </div>
                  <span style={badgeStyle(n ? 'info' : 'warn')}>
                    {n ? `${n} Zutaten` : 'keine Zutaten'}
                  </span>
                </button>
              );
            })}
          </>
        )}

        {mode === 'new' && (
          <form onSubmit={submit}>
            <fieldset disabled={busy || saving} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="form-grid">
              <label>
                {t('recipes.editor.name')}
                <input
                  required
                  value={form.name}
                  onChange={e => {
                    importedTitle.current = null;
                    setForm(previous => ({ ...previous, name: e.target.value }));
                  }}
                  placeholder={t('recipes.editor.nameExample')}
                />
              </label>

              {storageVersion === 2 && <>
                <label style={{flexDirection:'row',alignItems:'center'}}><input type="checkbox" style={{width:'auto'}}
                  checked={form.recipeToTry === true} onChange={event => setForm(previous => ({...previous,recipeToTry:event.target.checked}))}/>{t('recipes.labels.toTry')}</label>
                <label>{t('recipes.labels.freezable')}<select value={form.recipeFreezable === true ? 'yes' : form.recipeFreezable === false ? 'no' : 'unknown'}
                  onChange={event => setForm(previous => ({...previous, recipeFreezable:event.target.value === 'unknown' ? null : event.target.value === 'yes'}))}>
                  <option value="unknown">{t('recipes.labels.unknown')}</option>
                  <option value="yes">{t('recipes.labels.yes')}</option>
                  <option value="no">{t('recipes.labels.no')}</option>
                </select></label>
              </>}
              <label>
                {t('recipes.editor.link')}
                <input
                  value={form.recipeUrl}
                  onChange={e => setForm(previous => ({ ...previous, recipeUrl: e.target.value }))}
                  placeholder={t('recipes.editor.linkExample')}
                />
              </label>

              <label>
                {t('recipes.editor.photo')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={e => setPhoto(e.target.files?.[0] || null)}
                />
              </label>

              <label>
                {t('recipes.editor.pdf')}
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={e => selectPdf(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {structuredRecipeEditing && <RecipePdfReview t={t} formats={formats} state={pdfImport.state}
              onAccept={acceptPdf} onSkip={pdfImport.skip}/>}
            {structuredRecipeEditing && <StructuredRecipeEditor t={t} formats={formats} stock={stock} meals={meals} storageVersion={storageVersion}
              value={form.recipeDetails ?? createRecipeDetailsDraft()}
              onChange={recipeDetails => setForm(previous => ({ ...previous, recipeDetails }))}/>}
            <IngredientsEditor t={t} stock={stock} normalized={storageVersion === 2} value={ings} onChange={setIngs}/>

            <button className="primary" disabled={busy || (structuredRecipeEditing && pdfImport.blocked)}>
              <Check size={16}/> {busy ? t('common.actions.saving') : t('recipes.editor.saveAndSelect')}
            </button>
            </fieldset>
          </form>
        )}
    </ModalSurface>
  );
}
