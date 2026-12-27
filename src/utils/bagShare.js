import LZString from 'lz-string';
import { BAG_COLORS } from '../data/bagColors.js';
import { PRODUCTS } from '../data/products.js';

const validColorIds = new Set(BAG_COLORS.map((c) => c.id));
const validProductIds = new Set(PRODUCTS.map((p) => p.id));

export function encodeBagToParam(bag) {
  const payload = {
    n: String(bag.name || 'Makyaj Çantam').slice(0, 60),
    c: String(bag.creator || 'Demo User').slice(0, 40),
    k: validColorIds.has(bag.colorId) ? bag.colorId : BAG_COLORS[0].id,
    p: Array.isArray(bag.productIds)
      ? bag.productIds.filter((id) => validProductIds.has(id)).slice(0, 30)
      : [],
  };
  return LZString.compressToEncodedURIComponent(JSON.stringify(payload));
}

export function decodeBagFromParam(encodedParam) {
  if (!encodedParam || typeof encodedParam !== 'string') return null;
  try {
    const raw = LZString.decompressFromEncodedURIComponent(encodedParam);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const name = String(parsed.n || parsed.name || '').trim();
    const creator = String(parsed.c || parsed.creator || 'Demo User').trim();
    const colorId = parsed.k || parsed.colorId || BAG_COLORS[0].id;
    const rawProducts = Array.isArray(parsed.p)
      ? parsed.p
      : Array.isArray(parsed.productIds)
        ? parsed.productIds
        : [];
    const productIds = [...new Set(rawProducts.filter((id) => validProductIds.has(id)))];

    if (!name || productIds.length === 0) return null;

    return {
      name: name.slice(0, 60),
      creator: creator.slice(0, 40) || 'Demo User',
      colorId: validColorIds.has(colorId) ? colorId : BAG_COLORS[0].id,
      productIds,
    };
  } catch {
    return null;
  }
}

export function buildShareUrl(bag) {
  const encoded = encodeBagToParam(bag);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/demo?bag=${encoded}`;
}
