import { CONFIG } from './config.js';
import { daysUntil, escapeHtml, formatDate, formatDateTime } from './utils.js';

export function productDateStatus(product) {
  const days = daysUntil(product.expirationDate);
  if (days === null) return { key: 'no-date', label: 'No expiration date' };
  if (days < 0) return { key: 'expired', label: `Expired ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago` };
  if (days <= CONFIG.EXPIRING_SOON_DAYS) return { key: 'soon', label: days === 0 ? 'Expires today' : `Expires in ${days} day${days === 1 ? '' : 's'}` };
  return { key: 'valid', label: `Valid for ${days} days` };
}

export function filterAndSortProducts(products, { query = '', filter = 'all', sort = 'expiration-asc' } = {}) {
  const normalizedQuery = query.trim().toLocaleLowerCase('de-AT');
  let result = products.filter((product) => {
    const status = productDateStatus(product).key;
    const haystack = [product.name, product.brand, product.category, product.barcode, product.unit]
      .join(' ')
      .toLocaleLowerCase('de-AT');
    if (normalizedQuery && !haystack.includes(normalizedQuery)) return false;
    if (filter === 'all') return true;
    if (filter === 'barcode') return product.source === 'barcode';
    if (filter === 'manual') return product.source === 'manual';
    return status === filter;
  });

  const dateValue = (value) => value ? Number(String(value).replaceAll('-', '')) : Number.MAX_SAFE_INTEGER;
  result = [...result].sort((a, b) => {
    if (sort === 'added-desc') return String(b.addedAt).localeCompare(String(a.addedAt));
    if (sort === 'name-asc') return a.name.localeCompare(b.name, 'de-AT', { sensitivity: 'base' });
    if (sort === 'quantity-desc') return b.quantity - a.quantity || a.name.localeCompare(b.name, 'de-AT');
    return dateValue(a.expirationDate) - dateValue(b.expirationDate) || a.name.localeCompare(b.name, 'de-AT');
  });
  return result;
}

export function renderInventoryCards(container, products) {
  container.innerHTML = products.map((product) => {
    const status = productDateStatus(product);
    return `
      <article class="inventory-card card" data-product-id="${escapeHtml(product.id)}">
        <div class="inventory-card-header">
          <div>
            <h3>${escapeHtml(product.name)}</h3>
            <span class="status-pill ${status.key}">${escapeHtml(status.label)}</span>
          </div>
          <strong>× ${product.quantity}</strong>
        </div>
        <div class="product-meta">
          ${product.brand ? `<span><strong>Brand:</strong> ${escapeHtml(product.brand)}</span>` : ''}
          ${product.category ? `<span><strong>Category:</strong> ${escapeHtml(product.category)}</span>` : ''}
          ${product.unit ? `<span><strong>Unit:</strong> ${escapeHtml(product.unit)}</span>` : ''}
          ${product.barcode ? `<span><strong>Barcode:</strong> ${escapeHtml(product.barcode)}</span>` : ''}
          <span><strong>Expiration:</strong> ${escapeHtml(formatDate(product.expirationDate))}</span>
          <span><strong>Added:</strong> ${escapeHtml(formatDateTime(product.addedAt))}</span>
          <span><span class="sync-dot ${product.syncStatus === 'synced' ? 'synced' : ''}"></span>${product.syncStatus === 'synced' ? 'Synced' : 'Pending sync'}</span>
        </div>
        <div class="card-actions">
          <button class="button button-ghost button-small" type="button" data-action="edit" data-id="${escapeHtml(product.id)}">Edit</button>
          <button class="button button-danger button-small" type="button" data-action="delete" data-id="${escapeHtml(product.id)}">Remove</button>
        </div>
      </article>`;
  }).join('');
}

export function renderInventoryTable(tbody, products) {
  tbody.innerHTML = products.map((product) => {
    const status = productDateStatus(product);
    return `
      <tr data-product-id="${escapeHtml(product.id)}">
        <td><strong>${escapeHtml(product.name)}</strong>${product.brand ? `<br><small>${escapeHtml(product.brand)}</small>` : ''}</td>
        <td>${product.quantity}${product.unit ? ` ${escapeHtml(product.unit)}` : ''}</td>
        <td><span class="status-pill ${status.key}">${escapeHtml(formatDate(product.expirationDate))}</span></td>
        <td>${escapeHtml(product.barcode || '—')}</td>
        <td>${escapeHtml(formatDateTime(product.addedAt))}</td>
        <td>
          <div class="card-actions">
            <button class="button button-ghost button-small" type="button" data-action="edit" data-id="${escapeHtml(product.id)}">Edit</button>
            <button class="button button-danger button-small" type="button" data-action="delete" data-id="${escapeHtml(product.id)}">Remove</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}
