import { useState } from 'react';

export function useEditing({
  dataRef, setEditIngredients, setEditPhotoFile, setEditPhotoRemove,
  setEditPdfFile, setEditPdfRemove
}) {
  const [editing, setEditing] = useState(null); // { kind, id }

  const startEdit = (kind, id) => {
    const key = {
      stock: 'stock',
      meal: 'freezerMeals',
      catalog: 'catalog',
      shopping: 'shopping'
    }[kind];
    const original = key && dataRef.current[key].find(x => x.id === id);
    setEditing({ kind, id, original: original ? structuredClone(original) : null });
    if (kind === 'meal') {
      const m = dataRef.current.freezerMeals.find(x => x.id === id);
      setEditIngredients((m?.ingredients || []).map(i => ({ ...i })));
    }
    setEditPhotoFile(null);
    setEditPhotoRemove(false);
    setEditPdfFile(null);
    setEditPdfRemove(false);
  };
  const cancelEdit = () => setEditing(null);

  const isEditing = (kind, id) => editing?.kind === kind && editing.id === id;


  return {
    editing, setEditing, startEdit, isEditing,
    cancelEdit
  };
}
