import { PURCHASE_SHOPS, SHOP_COLORS } from '../constants/shops.js';

const SHOP_COLOR_ROLES = {
  Rewe: 'rewe', Kaufland: 'kaufland', Lidl: 'lidl', Aldi: 'aldi', Norma: 'norma', Andere: 'other'
};
const shopColor = sh => {
  const role = Object.hasOwn(SHOP_COLOR_ROLES, sh) ? SHOP_COLOR_ROLES[sh] : 'other';
  const fallback = Object.hasOwn(SHOP_COLORS, sh) ? SHOP_COLORS[sh] : '#9e9e9e';
  return `var(--color-shop-${role}, ${fallback})`;
};
const shopKeys = byShop =>
  Object.keys(byShop).sort((a, b) => {
    const ia = PURCHASE_SHOPS.indexOf(a);
    const ib = PURCHASE_SHOPS.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

export { shopColor, shopKeys };
