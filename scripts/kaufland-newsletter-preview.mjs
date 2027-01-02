import { pathToFileURL } from 'node:url';
import { normalizeKauflandPreviewCard } from '../src/domain/newsletters/kauflandNewsletterPreview.js';

// Expects selected, transcribed product fields, not raw newsletters. No
// network, DOM, links, sender address, source content or persistent output.
const maxBytes=512*1024;
const allowed=new Set(['name','price','package','validity','deposit']);
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const invalid=()=>{throw new Error('KAUFLAND_PREVIEW_INPUT');};
export function previewKauflandCards(input) {
  if (!record(input)||Object.keys(input).some(k=>!['cards','currency','region','channel'].includes(k))||!Array.isArray(input.cards)||input.cards.length>200) invalid();
  const candidates=[],rejected=[];
  for(const [index,fields] of input.cards.entries()) {
    if(!record(fields)||Object.keys(fields).some(k=>!allowed.has(k))||Object.values(fields).some(v=>typeof v!=='string'&&v!==null)) { rejected.push({cardNumber:index+1,reason:'invalid-fields'});continue; }
    candidates.push({cardNumber:index+1,...normalizeKauflandPreviewCard(fields,input)});
  }
  return {retailer:'Kaufland',state:'review-required',sourceVerified:false,layoutVerified:false,selectedCards:input.cards.length,candidates,rejected,
    usableFields:{names:candidates.filter(x=>x.name).length,prices:candidates.filter(x=>x.priceCents!==null).length,quantities:candidates.filter(x=>x.quantity!==null).length,completeDates:candidates.filter(x=>x.validFrom&&x.validUntil).length}};
}
async function main(){
  if(process.argv.length!==2)invalid();
  let length=0;const chunks=[];
  for await(const chunk of process.stdin){length+=chunk.length;if(length>maxBytes)invalid();chunks.push(chunk);}
  let input;try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{invalid();}
  process.stdout.write(`${JSON.stringify(previewKauflandCards(input),null,2)}\n`);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{await main();}catch{process.stderr.write('KAUFLAND_PREVIEW_INPUT\n');process.exitCode=1;}
}
