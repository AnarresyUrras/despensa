import { PURCHASE_SHOPS, SHOP_COLORS } from '../constants/shops.js';

const shopColor = sh => SHOP_COLORS[sh] || '#9e9e9e';
const shopKeys = byShop =>
  Object.keys(byShop).sort((a, b) => {
    const ia = PURCHASE_SHOPS.indexOf(a);
    const ib = PURCHASE_SHOPS.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

export { shopColor, shopKeys };
