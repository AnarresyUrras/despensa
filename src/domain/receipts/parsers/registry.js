import { normaParser } from './norma.js';
import { reweParser } from './rewe.js';
import { lidlParser } from './lidl.js';
import { dmParser } from './dm.js';

// Unknown retailers continue to use the generic parser. Add new retailer
// strategies here once their layouts are covered by regression fixtures.
const retailerParsers = [normaParser, reweParser, lidlParser, dmParser];

export function detectRetailerParser(header, lines, knownRetailer) {
  const matches = retailerParsers.filter(parser => parser.matches(header));
  if (matches.length > 0) return matches.length === 1 ? matches[0] : null;
  if (knownRetailer) return null;
  const secondary = retailerParsers.filter(parser => parser.matchesSecondary?.(lines));
  return secondary.length === 1 ? secondary[0] : null;
}

export const supportedReceiptParsers = Object.freeze(retailerParsers.map(parser => parser.retailer));

export function getRetailerParser(retailer) {
  const parser = retailerParsers.find(entry => entry.retailer === retailer);
  if (!parser) throw new RangeError('Unsupported receipt parser');
  return parser;
}
