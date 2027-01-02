import { newsletterFieldText, parseNormaPackage, parseNormaValidity } from './normaNewsletterPreview.js';

// Offline, review-only extraction of individually selected plain-text fields.
// This is not an email parser, sender/region verifier, or promotion writer.
const amount = '(\\d{1,5}[,.]\\d{2})';
const money = `${amount}(?:\\s*(?:€|Euro))?`;
const discountPattern = new RegExp(`^-(\\d{1,2})%\\s+${money}\\s+${money}$`, 'iu');
const actionPattern = new RegExp(`^(?:(?:aktion|knüller)\\s+)?nur\\s+${money}(\\*)?$`, 'iu');
const cardPattern = new RegExp(`^(?:mit Kaufland Card XTRA:\\s*${money}|für\\s+${money}\\*\\*)\\s*;\\s*ohne Kaufland Card XTRA:\\s*${money}$`, 'iu');
const depositPattern = new RegExp(`^\\(\\+\\s*${money}\\s+(?:Flaschenpfand|Pfand)\\)$`, 'iu');

function cents(value) {
  const match = /^(\d{1,5})[,.](\d{2})$/u.exec(value ?? '');
  if (!match) return null;
  const n = Number(match[1]) * 100 + Number(match[2]);
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}

export function parseKauflandPriceEvidence(value, currency) {
  const text = newsletterFieldText(value, 160);
  if (!text || currency !== 'EUR') return null;
  const discount = discountPattern.exec(text);
  if (discount) {
    const percentage = Number(discount[1]), previousCents = cents(discount[2]), priceCents = cents(discount[3]);
    // A printed percentage may be floored or rounded. The two explicitly
    // ordered monetary amounts must agree within one percentage point.
    if (!previousCents || !priceCents || priceCents >= previousCents || percentage < 1 ||
      Math.abs((previousCents-priceCents)*100/previousCents-percentage) >= 1) return null;
    return { priceCents, previousCents, ordinaryCents:null, percentage, condition:'unknown', limitedStock:false };
  }
  const promotion = actionPattern.exec(text);
  if (promotion) {
    const priceCents = cents(promotion[1]);
    return priceCents ? { priceCents, previousCents:null, ordinaryCents:null, percentage:null, condition:'unknown', limitedStock:Boolean(promotion[2]) } : null;
  }
  const loyalty = cardPattern.exec(text);
  if (loyalty) {
    const priceCents = cents(loyalty[1] ?? loyalty[2]), ordinaryCents = cents(loyalty[3]);
    if (!priceCents || !ordinaryCents || priceCents >= ordinaryCents) return null;
    return { priceCents, previousCents:null, ordinaryCents, percentage:null, condition:'conditional', limitedStock:false };
  }
  return null;
}

export function parseKauflandPackage(value) {
  const text = newsletterFieldText(value, 120);
  if (!text) return null;
  if (/^je\s+Stück$/iu.test(text)) return { quantity:1, unit:'pieces' };
  // Permit exact measured German package abbreviations, not quantity
  // ranges, alternative variants, counts plus variable weights, or €/unit.
  const match = /^je\s+(\d{1,6}(?:[,.]\d{1,3})?)-(kg|g|ml|l)-(?:PET-)?(?:Packg\.?|Packung|Großpackg\.?|Großpackung|Fl\.?|Flasche|Becher|Glas|Sack|Beutel|Netz|Dose|Tube)$/iu.exec(text);
  return parseNormaPackage(match ? `${match[1]} ${match[2]}` : text);
}

export function parseKauflandValidity(value) {
  const text = newsletterFieldText(value, 160);
  if (!text) return null;
  const day = /^Gültig am (\d{2}\.\d{2}\.\d{4})$/iu.exec(text);
  return parseNormaValidity(day ? `vom ${day[1]} bis ${day[1]}` : text.replace(/^Gültig\s+/iu,''));
}

export function normalizeKauflandPreviewCard(fields, { currency=null, region=null, channel=null } = {}) {
  const name = newsletterFieldText(fields?.name, 240);
  const price = parseKauflandPriceEvidence(fields?.price,currency);
  const pack = parseKauflandPackage(fields?.package);
  const dates = parseKauflandValidity(fields?.validity);
  const depositText = newsletterFieldText(fields?.deposit,80);
  const printedDeposit = depositText && depositPattern.exec(depositText);
  const depositCents = printedDeposit && currency === 'EUR' ? cents(printedDeposit[1]) : null;
  const safeRegion = typeof region === 'string' && /^(?:DE|\d{5})$/u.test(region) ? region : null;
  const safeChannel = channel === 'store' ? channel : null;
  const reasons = ['review-required','public-source-unverified'];
  if (!name) reasons.push('name-unavailable');
  if (!price) reasons.push('price-ambiguous');
  if (!pack) reasons.push('quantity-ambiguous');
  if (!dates?.validFrom || !dates.validUntil) reasons.push('validity-incomplete');
  if (!safeRegion || !safeChannel) reasons.push('scope-unconfirmed');
  if (fields?.deposit && !depositCents) reasons.push('deposit-ambiguous');
  if (price?.condition === 'conditional') reasons.push('conditional-price');
  else reasons.push('condition-unconfirmed');
  return {
    retailer:'Kaufland',source:'newsletter-plain-text-preview',state:'review-required',sourceUrl:null,
    region:safeRegion,channel:safeChannel,name,
    priceCents:price?.priceCents ?? null,previousCents:price?.previousCents ?? null,ordinaryCents:price?.ordinaryCents ?? null,
    percentage:price?.percentage ?? null,condition:price?.condition ?? 'unknown',limitedStock:price?.limitedStock ?? false,
    quantity:pack?.quantity ?? null,unit:pack?.unit ?? null,depositCents:depositCents ?? null,
    validFrom:dates?.validFrom ?? null,validUntil:dates?.validUntil ?? null,reasons
  };
}
