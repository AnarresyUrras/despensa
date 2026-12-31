// A profile is a small, versioned geometry-only template. It contains neither
// text nor amounts; visible, independently validated page evidence is required.
const kinds=['single','pair','triplet'];
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const rounded=v=>Math.round(v*10000)/10000;
const rect=b=>b?.priceBox;
const center=b=>({x:rect(b).x+rect(b).width/2,y:rect(b).y+rect(b).height/2});
const validBox=b=>b&&typeof b.id==='string'&&Number.isSafeInteger(b.amountCents)&&b.amountCents>0&&rect(b)&&
  ['x','y','width','height'].every(k=>finite(rect(b)[k]))&&rect(b).width>0&&rect(b).height>0&&rect(b).x>=0&&rect(b).y>=0&&rect(b).x+rect(b).width<=1.002&&rect(b).y+rect(b).height<=1.002;
const relative=(b,c)=>({dx:rounded((center(b).x-center(c).x)/rect(c).width),dy:rounded((center(b).y-center(c).y)/rect(c).height),w:rounded(rect(b).width/rect(c).width),h:rounded(rect(b).height/rect(c).height)});
const currentShape=b=>({width:rounded(rect(b).width),height:rounded(rect(b).height)});
const isClose=(a,b,tolerance)=>Math.abs(a-b)<=tolerance;
const similar=(a,b)=>a&&b&&isClose(a.dx,b.dx,.30)&&isClose(a.dy,b.dy,.8)&&isClose(a.w,b.w,Math.max(.18,b.w*.50))&&isClose(a.h,b.h,Math.max(.18,b.h*.45));
const near=(a,b)=>{const d=relative(a,b);const ar=rect(a),br=rect(b);return Math.abs(d.dx)<=1.5&&Math.abs(d.dy)<=3.2&&Math.min(ar.x+ar.width,br.x+br.width)-Math.max(ar.x,br.x)>.25*Math.min(ar.width,br.width);};
const hasRole=(b,role)=>b.roleHint===role;
function knownCurrent(b){return validBox(b)&&!hasRole(b,'discount')&&!hasRole(b,'previous')&&b.labelRole!=='previous';}
function knownPrevious(b){return validBox(b)&&!hasRole(b,'discount')&&b.labelRole!=='current';}
const possibleDiscount=b=>validBox(b)&&!b.labelRole&&!hasRole(b,'previous');
function validRoles(c,p,d){
  if(!knownCurrent(c)||p&&!knownPrevious(p)||d&&!possibleDiscount(d)||d&&!p)return false;
  if(p&&(p.id===c.id||p.amountCents<=c.amountCents||!near(p,c)))return false;
  if(d&&(d.id===p.id||d.id===c.id||p.amountCents-c.amountCents!==d.amountCents||!near(d,c)))return false;
  return true;
}
const validSample=s=>s&&Array.isArray(s.boxes)&&!s.overflow&&s.boxes.length>0&&s.boxes.length<=150&&s.boxes.every(validBox)&&new Set(s.boxes.map(b=>b.id)).size===s.boxes.length;
export function createFlyerLayoutProfile(sample,selection){
  if(!validSample(sample)||!selection)return null;
  const {currentId}=selection,previousId=selection.previousId||undefined,discountId=selection.discountId||undefined;
  const c=sample.boxes.find(b=>b.id===currentId),p=sample.boxes.find(b=>b.id===previousId),d=sample.boxes.find(b=>b.id===discountId);
  if(previousId&&!p||discountId&&!d||!validRoles(c,p,d))return null;
  const profile={version:1,kind:d?'triplet':p?'pair':'single',geometry:{current:currentShape(c),...(p?{previous:relative(p,c)}:{}),...(d?{discount:relative(d,c)}:{})}};
  // Refuse ambiguous configurations in the calibration page itself.
  return resolveFlyerLayoutProfile(sample,profile,{partial:true})?.some(m=>m.currentId===currentId&&m.previousId===previousId&&m.discountId===discountId)?profile:null;
}
const only=(o,keys)=>o&&typeof o==='object'&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const validRelative=o=>only(o,['dx','dy','w','h'])&&Object.values(o).every(finite)&&Math.abs(o.dx)<=1.5&&Math.abs(o.dy)<=3.2&&o.w>0&&o.w<=10&&o.h>0&&o.h<=10;
export function validFlyerLayoutProfile(profile){
  if(!only(profile,['version','kind','geometry'])||profile.version!==1||!kinds.includes(profile.kind))return false;
  const {geometry:g,kind}=profile;
  return only(g,['current',...(kind!=='single'?['previous']:[]),...(kind==='triplet'?['discount']:[])])&&only(g.current,['width','height'])&&Object.values(g.current).every(v=>finite(v)&&v>0&&v<=1)&&
    (kind==='single'||validRelative(g.previous))&&(kind!=='triplet'||validRelative(g.discount));
}
export function resolveFlyerLayoutProfile(sample,profile,{partial=false}={}){
  if(!validSample(sample)||!validFlyerLayoutProfile(profile))return null;
  const {kind,geometry:g}=profile,results=[];
  const boxes=sample.boxes;
  for(const c of boxes){
    if(!knownCurrent(c)||!c.anchor||!isClose(rect(c).width/rect(c).height,g.current.width/g.current.height,Math.max(.6,g.current.width/g.current.height*.40)))continue;
    const nearBoxes=boxes.filter(b=>b!==c&&near(b,c));
    if(kind==='single'){
      if(!nearBoxes.some(b=>b.anchor||hasRole(b,'previous')||hasRole(b,'discount')))results.push({currentId:c.id});
      continue;
    }
    const previous=nearBoxes.filter(b=>knownPrevious(b)&&similar(relative(b,c),g.previous)&&validRoles(c,b));
    const discounts=kind==='triplet'?nearBoxes.filter(b=>possibleDiscount(b)&&similar(relative(b,c),g.discount)):[undefined];
    const candidates=[];
    for(const p of previous)for(const d of discounts){
      if(!validRoles(c,p,d))continue;
      if(nearBoxes.some(b=>b!==p&&b!==d&&(b.anchor||hasRole(b,'previous')||hasRole(b,'discount'))))continue;
      candidates.push({currentId:c.id,previousId:p.id,...(d?{discountId:d.id}:{})});
    }
    if(candidates.length>1)return null;
    if(candidates.length===1)results.push(candidates[0]);
  }
  const assigned=results.flatMap(m=>Object.values(m));
  if(!results.length||new Set(assigned).size!==assigned.length||(!partial&&boxes.some(b=>(b.anchor||hasRole(b,'discount')||hasRole(b,'previous'))&&!assigned.includes(b.id))))return null;
  return results;
}
export const matchFlyerLayoutProfile=(sample,profile)=>Boolean(resolveFlyerLayoutProfile(sample,profile));

// Several explicitly confirmed templates may cover one mixed-layout page.
// Identical role assignments are redundant; conflicting or shared amounts
// are ambiguous. A page is compatible only when all prominent price evidence
// and known deductions/old prices are covered by uniquely assigned groups.
export function matchFlyerLayoutProfiles(sample,profiles,{partial=false}={}){
  if(!validSample(sample)||!Array.isArray(profiles)||profiles.length<1||profiles.length>12||!profiles.every(validFlyerLayoutProfile))return null;
  const unique=new Map();
  for(const profile of profiles){
    const matches=resolveFlyerLayoutProfile(sample,profile,{partial:true});
    for(const match of matches??[])unique.set(JSON.stringify(match),match);
  }
  const results=[...unique.values()],assigned=results.flatMap(m=>Object.values(m));
  if(!results.length||new Set(assigned).size!==assigned.length||(!partial&&sample.boxes.some(b=>(b.anchor||hasRole(b,'discount')||hasRole(b,'previous'))&&!assigned.includes(b.id))))return null;
  return results;
}
