export const CONFIG = Object.freeze({
  APP_NAME: 'Fridger',
  APP_VERSION: '1.0.0',

  // Create a free Supabase project, then replace both placeholder values.
  // Use the browser-safe publishable key (or legacy anon key), never a secret/service-role key.
  SUPABASE_URL: 'https://jdaknayfbznnskhzrhbw.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_XUOAVTHOphhjrgwBJvF7ag_YwPWEYg-',

  OPEN_FOOD_FACTS_BASE_URL: 'https://world.openfoodfacts.org/api/v3/product',
  OPEN_FOOD_FACTS_COUNTRY: 'at',
  OPEN_FOOD_FACTS_LANGUAGE: 'de',

  BARCODE_SCAN_SECONDS: 7,
  EXPIRATION_SCAN_SECONDS: 7,
  EXPIRING_SOON_DAYS: 3,
  SCHEMA_VERSION: 1,

  SUPABASE_JS_URL: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.110.7/+esm',
  ZXING_JS_URL: 'https://cdn.jsdelivr.net/npm/@zxing/browser@0.2.1/+esm',
  TESSERACT_JS_URL: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  TESSERACT_LANG_PATH: 'https://tessdata.projectnaptha.com/4.0.0_fast',
  SHEETJS_URL: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs'
});

export function isSupabaseConfigured() {
  try {
    const url = new URL(CONFIG.SUPABASE_URL);
    return url.protocol === 'https:'
      && !CONFIG.SUPABASE_URL.includes('PASTE_')
      && !CONFIG.SUPABASE_PUBLISHABLE_KEY.startsWith('PASTE_')
      && CONFIG.SUPABASE_PUBLISHABLE_KEY.length > 20;
  } catch (_error) {
    return false;
  }
}
