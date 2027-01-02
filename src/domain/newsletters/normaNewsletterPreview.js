// Review-only fields from a single explicitly selected offer card. Nothing
// here verifies a newsletter's sender, store scope, or public promotion.
// This module cannot call the offer comparator, storage, or a network API.
const dayPattern = /^(\d{2})\.(\d{2})\.(\d{4})$/u;
const numberPattern = '\\d{1,6}(?:[,.]\\d{1,3})?';
const unitPattern = 'kg|g|ml|l|liter|stück|stk\\.?';
const measurePattern = new RegExp(`^(${numberPattern})\\s*(${unitPattern})$`, 'iu');
const multipackPattern = new RegExp(`^(\\d{1,3})\\s*[x×]\\s*(${numberPattern})\\s*(${unitPattern})$`, 'iu');
const bonusPattern = new RegExp(`^(${numberPattern})\\s*(${unitPattern})\\s*\\+\\s*(${numberPattern})\\s*(${unitPattern})\\s+gratis$`, 'iu');
const recognizedConditions = /\b(?:app|coupon|karte|card|nur\s+mit|rabattcode|mitglied|mitglieder|mindestkauf|mindestbestellwert|ab\s+\d+\s*(?:stück|stk\.?|packungen))\b/iu;

// textContent alone is not evidence that a field was visibly rendered. The
// offline caller requires an operator-selected mapping; unsafe/private values
// are refused rather than echoed into diagnostic output.
export function newsletterFieldText(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength * 4) return null;
  if (/[<>@]|(?:https?:|www\.|mailto:)|[\p{Cf}\p{Cc}]/iu.test(value.replace(/\s/gu, ' '))) return null;
  const normalized = value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

function packageMeasure(number, unit) {
  const quantity = Number(number.replace(',', '.'));
  if (!(quantity > 0) || quantity > 1e6) return null;
  const normalizedUnit = unit.toLowerCase();
  if (['stück', 'stk', 'stk.'].includes(normalizedUnit)) {
    return Number.isSafeInteger(quantity) ? { quantity, unit: 'pieces' } : null;
  }
  // Use integer g/ml; fractional gram/millilitre formats are not supported.
  const isMass = ['kg','g'].includes(normalizedUnit);
  const baseQuantity = quantity * (['kg', 'l', 'liter'].includes(normalizedUnit) ? 1000 : 1);
  const rounded = Math.round(baseQuantity);
  if (Math.abs(baseQuantity - rounded) > 1e-7 || !Number.isSafeInteger(rounded) || rounded < 1 || rounded > 1e6) return null;
  return { quantity: rounded, unit: isMass ? 'g' : 'ml' };
}

export function parseNormaPackage(value) {
  const raw = newsletterFieldText(value, 120)?.replace(/^je\s+/iu, '');
  if (!raw) return null;
  // An explicitly measured German compound like 500-g-Packung is exact.
  const compound = new RegExp(`^(${numberPattern})-(${unitPattern})-(?:packung|becher|beutel|flasche|dose)$`, 'iu').exec(raw);
  const text = compound ? `${compound[1]} ${compound[2]}` : raw;
  const single = measurePattern.exec(text);
  if (single) return packageMeasure(single[1], single[2]);
  const multiple = multipackPattern.exec(text);
  if (multiple) {
    const each = packageMeasure(multiple[2], multiple[3]);
    const count = Number(multiple[1]);
    if (!each || count < 1 || each.quantity * count > 1e6) return null;
    return { quantity: each.quantity * count, unit: each.unit };
  }
  const bonus = bonusPattern.exec(text);
  if (bonus) {
    const base = packageMeasure(bonus[1], bonus[2]);
    const extra = packageMeasure(bonus[3], bonus[4]);
    if (!base || !extra || base.unit !== extra.unit || base.quantity + extra.quantity > 1e6) return null;
    return { quantity: base.quantity + extra.quantity, unit: base.unit };
  }
  // Ranges, variants, approximate amounts, rates and absent units are review-only.
  return null;
}

export function parseNormaPrice(value) {
  const text = newsletterFieldText(value, 80);
  if (!text) return null;
  // One explicit € amount only. No starting price, starred amount, old+new
  // prices, discount percentage, rate, deposit or currency conversion.
  const match = /^(?:€\s*)?(\d{1,5})\s*[,.]\s*(\d{2})(?:\s*€)?$/u.exec(text);
  if (!match || (text.match(/€/gu)?.length ?? 0) !== 1) return null;
  const cents = Number(match[1]) * 100 + Number(match[2]);
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

function day(value) {
  const match = dayPattern.exec(value);
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== iso || Number(match[3]) < 2000) return null;
  return iso;
}

export function parseNormaValidity(value) {
  const text = newsletterFieldText(value, 160);
  if (!text) return null;
  const datePattern = '(\\d{2}\\.\\d{2}\\.\\d{4})';
  const range = new RegExp(`^(?:vom\\s+)?${datePattern}\\s*(?:bis|[-–—])\\s*${datePattern}$`, 'iu').exec(text);
  if (range) {
    const validFrom = day(range[1]);
    const validUntil = day(range[2]);
    return validFrom && validUntil && validFrom <= validUntil ? { validFrom, validUntil } : null;
  }
  const from = new RegExp(`^ab\\s+(?:(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag),?\\s+)?${datePattern}$`, 'iu').exec(text);
  if (from) {
    const validFrom = day(from[2]);
    if (!validFrom) return null;
    if (from[1]) {
      const weekdays = ['sonntag','montag','dienstag','mittwoch','donnerstag','freitag','samstag'];
      if (weekdays[new Date(`${validFrom}T00:00:00Z`).getUTCDay()] !== from[1].toLowerCase()) return null;
    }
    return { validFrom, validUntil:null };
  }
  // An isolated day could be an edition or send date; don't assign a period.
  return null;
}

export function normalizeNormaPreviewCard(fields, { region = null, channel = null } = {}) {
  const name = newsletterFieldText(fields?.name, 240);
  const priceCents = parseNormaPrice(fields?.price);
  const pack = parseNormaPackage(fields?.package);
  const validity = parseNormaValidity(fields?.validity);
  const conditionText = newsletterFieldText(fields?.condition, 300) ?? '';
  // Silence is not proof of an unconditional price. Actual review is required
  // even where an explicitly selected text matches a known loyalty condition.
  const condition = recognizedConditions.test(conditionText) ? 'conditional' : 'unknown';
  const safeRegion = typeof region === 'string' && /^(?:DE|\d{5})$/u.test(region) ? region : null;
  const safeChannel = channel === 'store' ? channel : null;
  const reasons = ['review-required', 'public-source-unverified'];
  if (!name) reasons.push('name-unavailable');
  if (!priceCents) reasons.push('price-ambiguous');
  if (!pack) reasons.push('quantity-ambiguous');
  if (!validity?.validFrom || !validity.validUntil) reasons.push('validity-incomplete');
  if (!safeRegion || !safeChannel) reasons.push('scope-unconfirmed');
  if (condition === 'unknown') reasons.push('condition-unconfirmed');
  else reasons.push('conditional-price');
  // Deliberately omit a public offer URL. Even if every field is usable, the
  // existing normalizeNewsletterOffer gate cannot treat this as verified.
  return {
    retailer:'NORMA', source:'newsletter-html-preview', state:'review-required',
    region:safeRegion, channel:safeChannel, sourceUrl:null,
    name, priceCents, quantity:pack?.quantity ?? null, unit:pack?.unit ?? null,
    validFrom:validity?.validFrom ?? null, validUntil:validity?.validUntil ?? null,
    condition, conditionText, reasons
  };
}
