import { useAppLocale } from '../../i18n/appLocale.js';
import { IngredientsEditor } from './IngredientsEditor.jsx';

export function RecipeEditor({
  meal, stock, normalized = false, editPhotoFile, setEditPhotoFile, editPhotoRemove,
  setEditPhotoRemove, editPdfFile, setEditPdfFile, editPdfRemove, setEditPdfRemove,
  editIngredients, setEditIngredients, t: translator
}) {
  const { t } = useAppLocale(translator);
  return (
    <div style={{ margin: '8px 0', display: 'grid', gap: 8 }}>
      <label>
        {t('recipes.editor.changePhoto')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          onChange={e => {
            setEditPhotoFile(e.target.files?.[0] || null);
            setEditPhotoRemove(false);
          }}
        />
      </label>

      {meal.photoPath && !editPhotoFile && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={editPhotoRemove}
            onChange={e => setEditPhotoRemove(e.target.checked)}
          />
          {t('recipes.editor.removePhoto')}
        </label>
      )}

      <label>
        {t('recipes.editor.changePdf')}
        <input
          type="file"
          accept="application/pdf"
          onChange={e => {
            setEditPdfFile(e.target.files?.[0] || null);
            setEditPdfRemove(false);
          }}
        />
      </label>

      {meal.pdfPath && !editPdfFile && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={editPdfRemove}
            onChange={e => setEditPdfRemove(e.target.checked)}
          />
          {t('recipes.editor.removePdf')}
        </label>
      )}

      <IngredientsEditor t={t} normalized={normalized}
        stock={stock}
        value={editIngredients}
        onChange={setEditIngredients}
      />
    </div>
  );
}
