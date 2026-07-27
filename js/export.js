import { CONFIG } from './config.js';
import { downloadBlob, formatDate, localDateKey } from './utils.js';

const COLUMNS = [
  ['ID', 'id'],
  ['Product name', 'name'],
  ['Brand', 'brand'],
  ['Category', 'category'],
  ['Quantity', 'quantity'],
  ['Unit', 'unit'],
  ['Barcode', 'barcode'],
  ['Expiration date', 'expirationDate'],
  ['Date added', 'addedAt'],
  ['Date updated', 'updatedAt'],
  ['Source', 'source'],
  ['Product image URL', 'productImageUrl']
];

function exportRows(products) {
  return products.map((product) => ({
    ...product,
    expirationDate: product.expirationDate || '',
    addedAt: product.addedAt || '',
    updatedAt: product.updatedAt || ''
  }));
}

export function exportCsv(products) {
  const headers = COLUMNS.map(([label]) => label);
  const rows = exportRows(products).map((product) => COLUMNS.map(([, key]) => csvCell(product[key])));
  const csv = `\uFEFF${headers.map(csvCell).join(';')}\r\n${rows.map((row) => row.join(';')).join('\r\n')}`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `fridger-inventory-${localDateKey()}.csv`);
}

export async function exportXlsx(products) {
  const XLSX = await import(CONFIG.SHEETJS_URL);
  const rows = exportRows(products).map((product) => {
    const row = {};
    for (const [label, key] of COLUMNS) row[label] = product[key] ?? '';
    if (product.expirationDate) {
      const [year, month, day] = product.expirationDate.split('-').map(Number);
      row['Expiration date'] = new Date(year, month - 1, day, 12, 0, 0);
    }
    if (product.addedAt) row['Date added'] = new Date(product.addedAt);
    if (product.updatedAt) row['Date updated'] = new Date(product.updatedAt);
    return row;
  });
  const worksheet = XLSX.utils.json_to_sheet(rows, {
    header: COLUMNS.map(([label]) => label),
    cellDates: true,
    dateNF: 'dd.mm.yyyy'
  });
  worksheet['!cols'] = [
    { wch: 38 }, { wch: 28 }, { wch: 20 }, { wch: 24 }, { wch: 10 }, { wch: 12 },
    { wch: 18 }, { wch: 17 }, { wch: 23 }, { wch: 23 }, { wch: 12 }, { wch: 48 }
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory');
  XLSX.writeFile(workbook, `fridger-inventory-${localDateKey()}.xlsx`);
}

export function exportJson(products) {
  const payload = {
    app: CONFIG.APP_NAME,
    appVersion: CONFIG.APP_VERSION,
    schemaVersion: CONFIG.SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    productCount: products.length,
    products: products.map(({ ownerId, syncStatus, ...product }) => product)
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `fridger-backup-${localDateKey()}.json`
  );
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function backupPreviewText(payload, products) {
  const exported = payload.exportedAt ? new Date(payload.exportedAt) : null;
  const exportLabel = exported && !Number.isNaN(exported.getTime())
    ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(exported)
    : 'Unknown date';
  const dated = products.filter((item) => item.expirationDate).length;
  return `${products.length} products · ${dated} with expiration dates · exported ${exportLabel}`;
}
