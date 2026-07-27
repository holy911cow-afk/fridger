import { CONFIG } from './config.js';
import { cleanText, normalizeBarcode, withTimeout } from './utils.js';

export async function lookupProductByBarcode(barcode) {
  const code = normalizeBarcode(barcode);
  if (!code) return { found: false, reason: 'invalid-barcode' };

  const fields = [
    'code',
    'product_name_de',
    'product_name',
    'generic_name_de',
    'generic_name',
    'brands',
    'categories',
    'image_front_small_url',
    'image_front_url'
  ].join(',');

  const url = new URL(`${CONFIG.OPEN_FOOD_FACTS_BASE_URL}/${encodeURIComponent(code)}`);
  url.searchParams.set('product_type', 'food');
  url.searchParams.set('cc', CONFIG.OPEN_FOOD_FACTS_COUNTRY);
  url.searchParams.set('fields', fields);

  let response;
  try {
    response = await withTimeout(fetch(url, { headers: { Accept: 'application/json' } }), 9000, 'Product lookup timed out');
  } catch (error) {
    return { found: false, reason: 'network', error };
  }

  if (response.status === 404) return { found: false, reason: 'not-found' };
  if (!response.ok) return { found: false, reason: 'server', error: new Error(`Open Food Facts returned HTTP ${response.status}`) };

  try {
    const data = await response.json();
    const product = data?.product;
    if (!product) return { found: false, reason: 'not-found' };

    // German fields are preferred. No product text is translated by Fridger.
    const name = cleanText(product.product_name_de || product.product_name || product.generic_name_de || product.generic_name, 160);
    return {
      found: Boolean(name || product.brands),
      product: {
        name,
        brand: cleanText(product.brands, 120),
        category: cleanText(product.categories, 160),
        quantity: 1,
        unit: '',
        barcode: code,
        productImageUrl: cleanText(product.image_front_small_url || product.image_front_url, 1000),
        source: 'barcode'
      }
    };
  } catch (error) {
    return { found: false, reason: 'malformed', error };
  }
}
