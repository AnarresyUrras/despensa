import { validFlyerLayoutProfile } from '../../domain/flyers/flyerEvidence.js';

// Only versioned, bounded geometry is kept on this device. No source file,
// image, recognized product, price, URL or household/user identifiers.
export const FLYER_PROFILE_STORAGE_KEY='squiroo:flyer-layout-profiles:v1';
const MAX_PROFILES=12;
export function loadFlyerLayoutProfiles(storage){
  try{
    const raw=(storage??globalThis.localStorage).getItem(FLYER_PROFILE_STORAGE_KEY);
    if(!raw||raw.length>16000)return [];
    const values=JSON.parse(raw);
    return Array.isArray(values)?values.slice(0,MAX_PROFILES).filter(validFlyerLayoutProfile):[];
  }catch{return [];}
}
export function rememberFlyerLayoutProfile(profiles,profile,storage){
  if(!validFlyerLayoutProfile(profile))return {profiles,persisted:false};
  const key=JSON.stringify(profile),next=[profile,...profiles.filter(p=>validFlyerLayoutProfile(p)&&JSON.stringify(p)!==key)].slice(0,MAX_PROFILES);
  try{(storage??globalThis.localStorage).setItem(FLYER_PROFILE_STORAGE_KEY,JSON.stringify(next));return {profiles:next,persisted:true};}
  catch{return {profiles:next,persisted:false};}
}
export function forgetFlyerLayoutProfiles(storage){
  try{(storage??globalThis.localStorage).removeItem(FLYER_PROFILE_STORAGE_KEY);return true;}catch{return false;}
}
