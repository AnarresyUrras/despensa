import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { normalizeNormaPreviewCard, parseNormaValidity } from '../src/domain/newsletters/normaNewsletterPreview.js';

// Development-only offline sample inspection. jsdom.fragment parses into a
// template owner document without a Window/browsing context; scripts and
// subresources cannot run or load. Do not replace it with a live DOM/iframe.
// This does not auto-detect NORMA's actual layout; the operator supplies
// specific observed class tokens from an authorized sample.
const MAX_HTML_BYTES = 512 * 1024;
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_CARDS = 200;
const requiredMapping = ['cardClass','nameClass','priceClass','packageClass'];
const optionalMapping = ['conditionClass','validityClass','editionValidityClass'];
const allowedMapping = new Set([...requiredMapping,...optionalMapping]);
const token = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u;
const blockedTags = new Set(['script','style','template','noscript','head','title','svg','iframe','frame','object','embed','img','video','audio','canvas','link','meta','input','select','textarea','button']);
const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?|mso-hide\s*:\s*all)\s*(?:!important\s*)?(?:;|$)/iu;

function invalid(code) { throw new Error(code); }
function mappingFor(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>!allowedMapping.has(key)) ||
    requiredMapping.some(key=>!Object.hasOwn(value,key)) ||
    Object.values(value).some(className=>typeof className!=='string'||!token.test(className)) ||
    new Set(Object.values(value)).size !== Object.keys(value).length) invalid('NEWSLETTER_MAPPING');
  return value;
}
function blocked(element) {
  const tag=element.localName?.toLowerCase();
  return blockedTags.has(tag) || element.hasAttribute('hidden') || element.hasAttribute('inert') ||
    element.getAttribute('aria-hidden')?.trim().toLowerCase() === 'true' || hiddenStyle.test(element.getAttribute('style') ?? '');
}
function suppressed(element) {
  for(let parent=element;parent;parent=parent.parentElement) if(blocked(parent)) return true;
  return false;
}
function fieldText(element) {
  // Retain meaningful whitespace between block-level text fragments separated
  // by <br>. Adjacent inline price digits like 2,<sup>99</sup> stay together.
  const pieces=[];
  const blockTags=new Set(['br','div','p','li','td','th','tr','section']);
  const walk=node=>{
    if(node.nodeType===3) { pieces.push(node.data);return; }
    if(node.nodeType!==1||blocked(node)) return;
    if(blockTags.has(node.localName)) pieces.push(' ');
    for(const child of node.childNodes) walk(child);
    if(blockTags.has(node.localName)) pieces.push(' ');
  };
  walk(element);
  return pieces.join('');
}
function selectedField(scope, className, allFieldClasses, excludedCardSelector, withinCard) {
  if (!className) return { text:null, issue:null };
  const selector=`.${className}`;
  const nodes=Array.from(scope.querySelectorAll(selector)).filter(node=>!suppressed(node) && (
    withinCard ? node.closest(excludedCardSelector)===scope : node.closest(excludedCardSelector)===null));
  if (nodes.length!==1) return {text:null,issue:nodes.length>1?'multiple-fields':'missing-field'};
  const node=nodes[0];
  // A mapped name/price/quantity field must be a distinct container, never a
  // parent of another mapped field or a card wrapper. Do not flatten unrelated
  // fields, alternate prices or neighboring cards into one string.
  if(allFieldClasses.some(other=>other!==className&&(node.classList.contains(other)||node.querySelector(`.${other}`))) ||
    node.querySelector(excludedCardSelector)) return {text:null,issue:'overlapping-fields'};
  return {text:fieldText(node),issue:null};
}
function sameValidity(left,right) {
  const a=parseNormaValidity(left),b=parseNormaValidity(right);
  return Boolean(a&&b&&a.validFrom===b.validFrom&&a.validUntil===b.validUntil);
}

export function previewNormaHtml(input) {
  if (!input||typeof input!=='object'||Array.isArray(input)||typeof input.html!=='string'||Buffer.byteLength(input.html,'utf8')>MAX_HTML_BYTES) invalid('NEWSLETTER_HTML');
  const mapping=mappingFor(input.mapping);
  const {region=null,channel=null}=input;
  const fragment=JSDOM.fragment(input.html);
  if (fragment.ownerDocument.defaultView!==null) invalid('NEWSLETTER_CONTEXT');
  const cardSelector=`.${mapping.cardClass}`;
  const allFieldClasses=Object.entries(mapping).filter(([key])=>key!=='cardClass').map(([,value])=>value);
  const cards=[...fragment.querySelectorAll(cardSelector)];
  if (cards.length>MAX_CARDS) invalid('NEWSLETTER_LIMIT');
  const edition=selectedField(fragment,mapping.editionValidityClass,allFieldClasses,cardSelector,false);
  const candidates=[], rejected=[];
  cards.forEach((card,index)=>{
    const cardNumber=index+1;
    // Nested cards cannot be safely assigned to one merchandise item.
    if(suppressed(card)||card.parentElement?.closest(cardSelector)||card.querySelector(cardSelector)) {
      rejected.push({cardNumber,reason:suppressed(card)?'suppressed-card':'nested-card'});return;
    }
    const mapped=Object.fromEntries([
      ['name','nameClass'],['price','priceClass'],['package','packageClass'],['condition','conditionClass'],['validity','validityClass']
    ].map(([field,key])=>[field,selectedField(card,mapping[key],allFieldClasses,cardSelector,true)]));
    const fields=Object.fromEntries(Object.entries(mapped).map(([field,result])=>[field,result.text]));
    const fieldIssues=Object.entries(mapped).flatMap(([field,result])=>result.issue?[{field,reason:result.issue}]:[]);
    if(mapping.editionValidityClass) {
      if(edition.issue) fieldIssues.push({field:'edition-validity',reason:edition.issue});
      else if(fields.validity!==null&&!sameValidity(fields.validity,edition.text)) {
        fields.validity=null;fieldIssues.push({field:'validity',reason:'edition-card-conflict'});
      } else if(!mapping.validityClass) fields.validity=edition.text;
      // If per-card validity was explicitly mapped but missing/ambiguous,
      // don't fix it by assuming the edition range applies to this item.
    }
    const candidate=normalizeNormaPreviewCard(fields,{region,channel});
    candidates.push({cardNumber,...candidate,fieldIssues});
  });
  return {
    retailer:'NORMA',state:'review-required',layoutVerified:false,sourceVerified:false,
    selectedCards:cards.length,candidates,rejected,
    usableFields:{names:candidates.filter(row=>row.name!==null).length,prices:candidates.filter(row=>row.priceCents!==null).length,
      quantities:candidates.filter(row=>row.quantity!==null).length,completeDates:candidates.filter(row=>row.validFrom&&row.validUntil).length}
  };
}

async function runCli() {
  if(process.argv.length!==2) invalid('NEWSLETTER_INPUT');
  const chunks=[];
  let length=0;
  for await (const chunk of process.stdin) {
    length+=chunk.length;
    if(length>MAX_INPUT_BYTES) invalid('NEWSLETTER_LIMIT');
    chunks.push(chunk);
  }
  let input;
  try { input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
  catch { invalid('NEWSLETTER_INPUT'); }
  process.stdout.write(`${JSON.stringify(previewNormaHtml(input),null,2)}\n`);
}
const safeErrors=new Set(['NEWSLETTER_HTML','NEWSLETTER_MAPPING','NEWSLETTER_CONTEXT','NEWSLETTER_LIMIT','NEWSLETTER_INPUT']);
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  try { await runCli(); }
  catch(e) {
    process.stderr.write(`${safeErrors.has(e?.message)?e.message:'NEWSLETTER_PREVIEW_FAILED'}\n`);
    process.exitCode=1;
  }
}
