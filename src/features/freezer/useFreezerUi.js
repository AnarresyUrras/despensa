import { useEffect, useState } from 'react';
import { LOC_FREEZER_BIG } from '../../constants/locations.js';
import { FREEZER_MEAL } from '../../domain/freezerItemType.js';
import { today } from '../../utils/dates.js';

export function useFreezerUi() {
  const [freezerView, setFreezerView] = useState('stock'); // 'stock' | 'log' | 'layout'
  const [mealForm, setMealForm] = useState({
    name: '', date: today(), portions: '1', portionsS: '0', location: LOC_FREEZER_BIG,
    box: '', category: '', recipeUrl: '', recipeText: '', freezerItemType: FREEZER_MEAL
  });
  const [mealSort, setMealSort] = useState('name');
  const [mealCat, setMealCat] = useState('');
  const [mealStatus, setMealStatus] = useState('all'); // 'all' | 'in' | 'empty'
  const [showMealForm, setShowMealForm] = useState(false);
  const [mealIngredients, setMealIngredients] = useState([]);
  const [editIngredients, setEditIngredients] = useState([]);
  const [openRecipes, setOpenRecipes] = useState({});
  const [mealPhotoFile, setMealPhotoFile] = useState(null);
  const [mealPhotoPreview, setMealPhotoPreview] = useState('');
  const [mealPdfFile, setMealPdfFile] = useState(null);
  const [mealFileKey, setMealFileKey] = useState(0); // leert die Datei-Felder
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  const [editPhotoRemove, setEditPhotoRemove] = useState(false);
  const [editPdfFile, setEditPdfFile] = useState(null);
  const [editPdfRemove, setEditPdfRemove] = useState(false);

  // Vorschau des gewählten Fotos
  useEffect(() => {
    if (!mealPhotoFile) {
      setMealPhotoPreview('');
      return;
    }
    const preview = window.URL.createObjectURL(mealPhotoFile);
    setMealPhotoPreview(preview);
    return () => window.URL.revokeObjectURL(preview);
  }, [mealPhotoFile]);

  function resetFreezerUi() {
    setFreezerView('stock');
    setMealForm({ name: '', date: today(), portions: '1', portionsS: '0', location: LOC_FREEZER_BIG, box: '', category: '', recipeUrl: '', recipeText: '', freezerItemType: FREEZER_MEAL });
    setMealSort('name');
    setMealCat('');
    setMealStatus('all');
    setShowMealForm(false);
    setMealIngredients([]);
    setEditIngredients([]);
    setOpenRecipes({});
    setMealPhotoFile(null);
    setMealPhotoPreview('');
    setMealPdfFile(null);
    setMealFileKey(k => k + 1);
    setEditPhotoFile(null);
    setEditPhotoRemove(false);
    setEditPdfFile(null);
    setEditPdfRemove(false);
  }

  return {
    freezerView, setFreezerView, mealForm, setMealForm,
    mealSort, setMealSort, mealCat, setMealCat,
    mealStatus, setMealStatus, showMealForm, setShowMealForm,
    mealIngredients, setMealIngredients, editIngredients, setEditIngredients,
    openRecipes, setOpenRecipes, mealPhotoFile, setMealPhotoFile,
    mealPhotoPreview, mealPdfFile, setMealPdfFile, mealFileKey,
    setMealFileKey, editPhotoFile, setEditPhotoFile, editPhotoRemove,
    setEditPhotoRemove, editPdfFile, setEditPdfFile, editPdfRemove,
    setEditPdfRemove, resetFreezerUi
  };
}
