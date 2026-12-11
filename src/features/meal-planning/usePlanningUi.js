import { useState } from 'react';
import { today } from '../../utils/dates.js';

export function usePlanningUi() {
  const [cookPicker, setCookPicker] = useState(null);
  const [pickerDay, setPickerDay] = useState(null);
  const [todayStr, setTodayStr] = useState(today());



  function resetPlanningUi() {
    setCookPicker(null);
    setPickerDay(null);
  }

  return {
    cookPicker, setCookPicker, pickerDay, setPickerDay,
    todayStr, setTodayStr, resetPlanningUi
  };
}
