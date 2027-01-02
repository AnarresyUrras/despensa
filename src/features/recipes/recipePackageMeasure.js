import { canonicalPackageMeasure } from '../../domain/packageMeasure.js';
import { parseQuantity } from './ingredientConversion.js';

// These are container counts, not arbitrary piece units: a mass/volume
// may only be multiplied if the recipe itself states the amount per pack.
const groups=[
  ['dose','dosen','lata','latas','can','cans','tin','tins'],
  ['glas','gläser','glaeser','jar','jars','tarro','tarros','frasco','frascos'],
  ['flasche','flaschen','botella','botellas','bottle','bottles'],
  ['packung','packungen','päckchen','paeckchen','pack','packs','package','packages','paquete','paquetes','envase','envases','container','containers'],
  ['beutel','tüte','tüten','tuete','tueten','bag','bags','bolsa','bolsas'],
  ['karton','kartons','carton','cartons','cartón','cartones'],
  ['bote','botes'],
  ['schachtel','schachteln','box','boxes','caja','cajas']
];
const containerType=new Map(groups.flatMap((words,i)=>words.map(word=>[word,i])));
const word=String.raw`[\p{L}]+`;
const marker=String.raw`(?:je|à|cada|each|per|pro|por)`;
const approx=String.raw`(?:ca\.?|circa|etwa|aprox\.?|aproximadamente|approx\.?|approximately|about|around|~)`;
const measure=String.raw`((?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(kg|g|ml|l)`;
const prefix=new RegExp(String.raw`^${marker}(?:\s+((?!${approx}\s)${word}))?\s+(${approx}\s*)?${measure}$`,'iu');
const suffix=new RegExp(String.raw`^(${approx}\s*)?${measure}\s+${marker}(?:\s+(${word}))?$`,'iu');
const trailing=new RegExp(String.raw`^(.*?)\s+(\b(?:je|cada|each|per|pro|por)\s+.+|à\s+.+|(?:${approx}\s*)?${measure}\s+${marker}(?:\s+${word})?)$`,'iu');
const physicalToken=/\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)\b/iu;

function normalized(value){return String(value??'').normalize('NFC').trim().toLowerCase();}

// The optional container word must be the same kind as the ingredient's
// structured unit. For je/à/each alone, that unit already supplies context.
// Never infer that a bare '(400 g)' means per package; ignore ranges,
// competing printed measures, total/weight qualifiers and unsupported units.
export function explicitRecipePackageMeasure(ingredient){
  const count=parseQuantity(ingredient?.qty);
  const type=containerType.get(normalized(ingredient?.unit));
  const name=String(ingredient?.name??'').normalize('NFC').trim();
  if(type===undefined || !(count>0) || count>Number.MAX_SAFE_INTEGER || !name)return null;
  let description,expression;
  const parenthetical=/^(.*?)\s*\(([^()]*)\)$/u.exec(name);
  if(parenthetical){[,description,expression]=parenthetical;}
  else {
    // When outside parentheses, require the unambiguous per-pack
    // expression to be a terminal suffix, separated from the name.
    const match=trailing.exec(name);
    if(!match)return null;
    [,description,expression]=match;
  }
  if(!description.trim() || physicalToken.test(description))return null;
  let container,approximate,size,unit;
  const first=prefix.exec(expression.trim()),last=suffix.exec(expression.trim());
  if(first){[,container,approximate,size,unit]=first;}
  else if(last){[,approximate,size,unit,container]=last;}
  else return null;
  // "per"/"pro"/"por" without a named unit is not complete evidence.
  const requiresContainer=/\b(?:per|pro|por)\b/iu.test(expression);
  if((requiresContainer && !container) || (container && containerType.get(normalized(container))!==type))return null;
  const canonical=canonicalPackageMeasure(size,normalized(unit));
  if(!canonical || !['g','ml'].includes(canonical.unit))return null;
  const quantity=count*canonical.size;
  if(!Number.isFinite(quantity)||quantity<=0||quantity>Number.MAX_SAFE_INTEGER)return null;
  return {quantity,unit:canonical.unit,perPackage:canonical.size,approximate:Boolean(approximate)};
}

// A clove is an explicit counted recipe unit, not a bulk package or a
// volumetric spoon. A confirmed average mass must describe that same unit.
// Keep aliases narrow; bulbs, slices and other counts are not equivalent.
const averageCountUnits=new Set(['','pieces','stk','stück','zehe','zehen','clove','cloves','diente','dientes']);
export function isRecipeAverageCountUnit(unit){
  return averageCountUnits.has(normalized(unit));
}
export function explicitAverageCountLabel(unit){
  const count=normalized(unit);
  return ['zehe','zehen','clove','cloves','diente','dientes'].includes(count) ? String(unit).trim() : null;
}

// A blank recipe unit can mean an individual item only when an explicitly
// associated product has a valid count-based package. Never infer that a
// container, clove, spoon, mass or volume unit is a generic piece.
const plainPieceUnits=new Set(['','stück','stk','stk.','stück.','piece','pieces','pc','pcs','pc.','pcs.','unit','units','unidad','unidades','ud','uds','ud.','uds.']);
export function recipePieceQuantity(ingredient,product){
  if(product?.packUnit!=='pieces' || !Number.isSafeInteger(product.packSize) || product.packSize<=0 ||
      !plainPieceUnits.has(normalized(ingredient?.unit)))return null;
  const quantity=parseQuantity(ingredient?.qty);
  return quantity>0 && Number.isFinite(quantity) && quantity<=Number.MAX_SAFE_INTEGER ? quantity : null;
}
