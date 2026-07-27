import { CONFIG } from './config.js';
import { cleanText, normalizeBarcode, nowIso } from './utils.js';

export function parseQuantity(value) {
  const normalized = String(value ?? '').replace(',', '.').trim();
  const number = Number(normalized);
  if (!Number.isInteger(number) || number < 1) return null;
  return number;
}

export function isValidDateKey(value) {
  if (!value) return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

export function normalizeProduct(input, { preserveId = true } = {}) {
  const quantity = parseQuantity(input.quantity);
  const addedAt = input.addedAt && !Number.isNaN(Date.parse(input.addedAt)) ? input.addedAt : nowIso();
  const updatedAt = input.updatedAt && !Number.isNaN(Date.parse(input.updatedAt)) ? input.updatedAt : nowIso();
  const source = input.source === 'barcode' ? 'barcode' : 'manual';
  return {
    ...(preserveId && input.id ? { id: String(input.id) } : {}),
    name: cleanText(input.name, 160),
    brand: cleanText(input.brand, 120),
    category: cleanText(input.category, 160),
    quantity: quantity ?? 1,
    unit: cleanText(input.unit, 30),
    barcode: normalizeBarcode(input.barcode),
    expirationDate: isValidDateKey(input.expirationDate) ? (input.expirationDate || null) : null,
    addedAt,
    updatedAt,
    productImageUrl: cleanText(input.productImageUrl, 1000),
    source,
    status: 'active',
    schemaVersion: Number.isInteger(Number(input.schemaVersion)) ? Number(input.schemaVersion) : CONFIG.SCHEMA_VERSION
  };
}

export function validateProduct(input) {
  const product = normalizeProduct(input);
  const errors = [];
  if (!product.name) errors.push('Product name is required.');
  if (parseQuantity(input.quantity) === null) errors.push('Quantity must be a whole number of at least 1.');
  if (input.expirationDate && !isValidDateKey(input.expirationDate)) errors.push('Expiration date is invalid.');
  return { valid: errors.length === 0, errors, product };
}

export function parseRecognizedDate(text) {
  const normalizedText = String(text ?? '')
    .replace(/[|]/g, '1')
    .replace(/[Oo]/g, '0')
    .replace(/\s+/g, ' ');

  const phrasePattern = /(mindestens\s+haltbar\s+bis(?:\s+ende)?|mhd|zu\s+verbrauchen\s+bis|verbrauchen\s+bis)/i;
  const datePattern = /\b(0?[1-9]|[12]\d|3[01])\s*[.\/-]\s*(0?[1-9]|1[0-2])\s*[.\/-]\s*(\d{2}|\d{4})\b/g;
  const candidates = [];
  for (const match of normalizedText.matchAll(datePattern)) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    const key = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!isValidDateKey(key)) continue;
    const proximityStart = Math.max(0, match.index - 70);
    const nearbyText = normalizedText.slice(proximityStart, match.index + match[0].length);
    candidates.push({
      dateKey: key,
      score: phrasePattern.test(nearbyText) ? 2 : 1,
      raw: match[0],
      nearbyText
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.dateKey.localeCompare(b.dateKey));
  return candidates[0] ?? null;
}

export function validateBackup(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') return { valid: false, errors: ['Backup must be a JSON object.'], products: [] };
  if (!Array.isArray(payload.products)) return { valid: false, errors: ['Backup does not contain a products array.'], products: [] };
  if (payload.products.length > 10000) return { valid: false, errors: ['Backup contains too many products.'], products: [] };

  const products = [];
  const seenIds = new Set();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  for (let index = 0; index < payload.products.length; index += 1) {
    const candidate = payload.products[index];
    if (!candidate || typeof candidate !== 'object') {
      errors.push(`Product ${index + 1} is not an object.`);
      continue;
    }
    if (candidate.id && !uuidPattern.test(String(candidate.id))) {
      errors.push(`Product ${index + 1}: ID is not a valid UUID.`);
      continue;
    }
    if (candidate.id && seenIds.has(String(candidate.id))) {
      errors.push(`Product ${index + 1}: duplicate product ID.`);
      continue;
    }
    if (candidate.id) seenIds.add(String(candidate.id));

    const validation = validateProduct(candidate);
    if (!validation.valid) {
      errors.push(`Product ${index + 1}: ${validation.errors.join(' ')}`);
      continue;
    }
    products.push({ ...validation.product, id: candidate.id ? String(candidate.id) : undefined });
  }

  return { valid: errors.length === 0, errors, products };
}
