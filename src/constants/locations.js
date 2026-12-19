const LOC_PANTRY = 'Schrank 1';
const LOC_FRIDGE = 'Kühlschrank';
const LOC_FREEZER = 'Gefrierschrank';
const LOC_FREEZER_BIG = 'Großer Gefrierschrank';
const LOC_FREEZER_SMALL = 'Kleiner Gefrierschrank';

const MEAL_LOCATIONS = [LOC_FREEZER_BIG, LOC_FREEZER_SMALL];

// Historical data compatibility, not translatable application keys.
export const LEGACY_STORAGE_NAME_ALIASES = Object.freeze({
  Despensa: LOC_PANTRY,
  Speisekammer: LOC_PANTRY,
  Congelador: LOC_FREEZER,
  Nevera: LOC_FRIDGE,
  'Congelador grande': LOC_FREEZER_BIG,
  'Congelador pequeño': LOC_FREEZER_SMALL
});

export { LOC_PANTRY, LOC_FRIDGE, LOC_FREEZER, LOC_FREEZER_BIG, LOC_FREEZER_SMALL, MEAL_LOCATIONS };
