import { pathToFileURL } from 'node:url';
import { normalizeManualFlyerOffer, verifiedManualFlyerMetadata } from '../src/domain/newsletterOffers.js';
import { newsletterFieldText } from '../src/domain/newsletters/normaNewsletterPreview.js';

// Offline evidence benchmark, not a promotion/price-history comparator.
// Inputs are the reviewer's explicitly transcribed minimal evidence. Never
// accept a raw newsletter preview as a reviewed offer or return any offers,
// names, prices, terms, geographic/date values, references or identifiers.
const MAX_ROWS = 1000;
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const scopeFields = ['retailer', 'channel', 'region', 'validFrom', 'validUntil'];
const offerFields = [...scopeFields, 'name', 'quantity', 'unit', 'priceCents', 'condition', 'conditionText'];
const identityScopeFields = ['retailer', 'channel', 'region'];
const safeErrors = new Set([
  'COVERAGE_INPUT', 'COVERAGE_SCOPE', 'COVERAGE_REVIEW_REQUIRED', 'COVERAGE_LIMIT'
]);
const kinds = new Set(['offer', 'preview', 'link-only']);
const invalidReasons = ['shape', 'fields', 'outsideScope', 'conditionUnknown'];

function fail(code) { throw new Error(code); }
function isRecord(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function hasFields(value, required, optional = []) {
  return isRecord(value) && required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function reviewedScope(sample) {
  if (!hasFields(sample, ['reviewed', 'scope', 'rows']) || !Array.isArray(sample.rows)) fail('COVERAGE_INPUT');
  if (sample.reviewed !== true) fail('COVERAGE_REVIEW_REQUIRED');
  if (sample.rows.length > MAX_ROWS) fail('COVERAGE_LIMIT');
  // No implicit nationwide fallback or guessed source URL. The reviewer
  // separately confirms the edition scope on both samples.
  if (!hasFields(sample.scope, scopeFields)) fail('COVERAGE_SCOPE');
  const scope = verifiedManualFlyerMetadata(sample.scope);
  if (!scope) fail('COVERAGE_SCOPE');
  return scope;
}

// Preserve an exact decimal package identity across g/kg or ml/l. The
// production normalization gate applies a numeric rounding tolerance for
// price comparison; for evidence agreement do not collapse near quantities
// into the same package solely because of that tolerance.
function packageKey(row) {
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(String(row.quantity));
  if (!match) return null;
  let digits = (match[1] + (match[2] ?? '')).replace(/^0+/u, '');
  if (!digits) return null;
  let exponent = (['kg', 'l'].includes(row.unit) ? 3 : 0) - (match[2]?.length ?? 0);
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    exponent += 1;
  }
  return [row.comparableUnit, digits, exponent];
}
const canonicalText = text => text.normalize('NFC').replace(/\s+/gu, ' ').toLowerCase();

function reviewedOffer(raw, scope) {
  if (!hasFields(raw, offerFields, ['sourceUrl'])) return { invalid: 'shape' };
  const name = newsletterFieldText(raw.name, 240);
  const conditionText = raw.conditionText === '' ? '' : newsletterFieldText(raw.conditionText, 300);
  if (!name || conditionText === null) return { invalid: 'fields' };
  // Reuse the same metadata/price/quantity/condition gate as manual local flyer
  // evidence. A public URL is not required for authorized offline evidence;
  // if provided, it must already pass that gate. This is deliberately not
  // normalizeNewsletterOffer or an authorization to ingest/alert.
  const offer = normalizeManualFlyerOffer({ ...raw, name, conditionText });
  const pack = offer && packageKey(offer);
  if (!offer || !pack) return { invalid: 'fields' };
  if (identityScopeFields.some(field => offer[field] !== scope[field]) ||
      offer.validFrom < scope.validFrom || offer.validUntil > scope.validUntil) return { invalid: 'outsideScope' };
  // Missing condition evidence cannot be a verified agreement, even on
  // both sides. Loyalty/coupon prices can be measured separately as exact
  // conditional evidence, never as an unconditional deal.
  if (offer.condition === 'unknown') return { invalid: 'conditionUnknown' };

  const identityName = canonicalText(offer.name);
  return {
    row: {
      identityName, identity: JSON.stringify([identityName, ...pack]),
      priceCents: offer.priceCents,
      condition: offer.condition,
      conditionText: canonicalText(offer.conditionText),
      validFrom: offer.validFrom,
      validUntil: offer.validUntil
    }
  };
}

function sampleRows(sample, scope) {
  const statistics = {
    totalRows: sample.rows.length, comparableRows: 0,
    linkOnly: 0, preview: 0, unreviewed: 0, invalid: 0,
    invalidReasons: Object.fromEntries(invalidReasons.map(reason => [reason, 0]))
  };
  const rows = [];
  function rejected(reason) {
    statistics.invalid += 1;
    statistics.invalidReasons[reason] += 1;
  }
  for (const entry of sample.rows) {
    if (!hasFields(entry, ['kind', 'reviewed'], ['offer']) || !kinds.has(entry.kind) || typeof entry.reviewed !== 'boolean') {
      rejected('shape'); continue;
    }
    if (!entry.reviewed) {
      // Unreviewed content contributes a count only. No raw fields or
      // automatically parsed offer object belongs in this benchmark input.
      if (Object.hasOwn(entry, 'offer')) rejected('shape');
      else statistics.unreviewed += 1;
      continue;
    }
    if (entry.kind !== 'offer') {
      if (Object.hasOwn(entry, 'offer')) rejected('shape');
      else statistics[entry.kind === 'link-only' ? 'linkOnly' : 'preview'] += 1;
      continue;
    }
    const result = reviewedOffer(entry.offer, scope);
    if (result.invalid) { rejected(result.invalid); continue; }
    statistics.comparableRows += 1;
    rows.push(result.row);
  }
  return { statistics, rows };
}

function groupByIdentity(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.identity)) groups.set(row.identity, []);
    groups.get(row.identity).push(row);
  }
  return groups;
}

function compareUniqueRows(newsletterRows, flyerRows) {
  const newsletter = groupByIdentity(newsletterRows), flyer = groupByIdentity(flyerRows);
  const newsletterNames = new Set(newsletterRows.map(row => row.identityName));
  const flyerNames = new Set(flyerRows.map(row => row.identityName));
  const counts = {
    exactPairs: { total: 0, unconditional: 0, conditional: 0 },
    differingPairs: { total: 0, price: 0, condition: 0, date: 0 },
    ambiguous: { groups: 0, newsletterRows: 0, flyerRows: 0 },
    newsletterOnly: 0, flyerOnly: 0,
    // These are subsets of the unpaired counts, not prospective pairings.
    sameNameDifferentPackage: { newsletterRows: 0, flyerRows: 0 }
  };
  for (const identity of new Set([...newsletter.keys(), ...flyer.keys()])) {
    const n = newsletter.get(identity) ?? [], f = flyer.get(identity) ?? [];
    // Repeated same-name/package evidence in either reviewed source must
    // not be silently deduplicated or resolved by price/date. A reviewer
    // can revise the input after checking distinct variants/duplicate cards.
    if (n.length > 1 || f.length > 1) {
      counts.ambiguous.groups += 1;
      counts.ambiguous.newsletterRows += n.length;
      counts.ambiguous.flyerRows += f.length;
      continue;
    }
    if (!n.length) {
      counts.flyerOnly += 1;
      if (newsletterNames.has(f[0].identityName)) counts.sameNameDifferentPackage.flyerRows += 1;
      continue;
    }
    if (!f.length) {
      counts.newsletterOnly += 1;
      if (flyerNames.has(n[0].identityName)) counts.sameNameDifferentPackage.newsletterRows += 1;
      continue;
    }
    const price = n[0].priceCents !== f[0].priceCents;
    const condition = n[0].condition !== f[0].condition || n[0].conditionText !== f[0].conditionText;
    const date = n[0].validFrom !== f[0].validFrom || n[0].validUntil !== f[0].validUntil;
    if (price || condition || date) {
      counts.differingPairs.total += 1;
      if (price) counts.differingPairs.price += 1;
      if (condition) counts.differingPairs.condition += 1;
      if (date) counts.differingPairs.date += 1;
    } else {
      counts.exactPairs.total += 1;
      counts.exactPairs[n[0].condition] += 1;
    }
  }
  return counts;
}

export function benchmarkReviewedOfferCoverage(input) {
  if (!hasFields(input, ['newsletter', 'flyer'])) fail('COVERAGE_INPUT');
  const newsletterScope = reviewedScope(input.newsletter);
  const flyerScope = reviewedScope(input.flyer);
  // A DE-wide edition and a regional edition are not interchangeable. An
  // overlapping but different date window is not the same reviewed edition.
  const scopeDifferences = scopeFields.filter(field => newsletterScope[field] !== flyerScope[field]);
  const newsletter = sampleRows(input.newsletter, newsletterScope);
  const flyer = sampleRows(input.flyer, flyerScope);
  return {
    version: 1, state: 'offline-review-only', sourceVerified: false, scopeMatches: scopeDifferences.length === 0,
    scopeDifferences, newsletter: newsletter.statistics, flyer: flyer.statistics,
    comparison: scopeDifferences.length ? null : compareUniqueRows(newsletter.rows, flyer.rows)
  };
}

async function runCli() {
  if (process.argv.length !== 2) fail('COVERAGE_INPUT');
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > MAX_INPUT_BYTES) fail('COVERAGE_LIMIT');
    chunks.push(chunk);
  }
  let input;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { fail('COVERAGE_INPUT'); }
  process.stdout.write(JSON.stringify(benchmarkReviewedOfferCoverage(input), null, 2) + '\n');
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await runCli(); }
  catch (error) {
    process.stderr.write((safeErrors.has(error?.message) ? error.message : 'COVERAGE_FAILED') + '\n');
    process.exitCode = 1;
  }
}
