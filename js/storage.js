import { createId, nowIso } from './utils.js';
import { normalizeProduct } from './validation.js';

const DB_NAME = 'fridger-db';
const DB_VERSION = 3;
const PRODUCTS = 'products';
const OUTBOX = 'outbox';
const META = 'meta';

let databasePromise;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction was aborted.'));
  });
}

export function openDatabase() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('This browser does not support IndexedDB.'));
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;

      let productsStore;
      if (!db.objectStoreNames.contains(PRODUCTS)) {
        productsStore = db.createObjectStore(PRODUCTS, { keyPath: 'id' });
      } else {
        productsStore = transaction.objectStore(PRODUCTS);
      }
      if (!productsStore.indexNames.contains('ownerId')) productsStore.createIndex('ownerId', 'ownerId', { unique: false });
      if (!productsStore.indexNames.contains('barcode')) productsStore.createIndex('barcode', 'barcode', { unique: false });
      if (!productsStore.indexNames.contains('expirationDate')) productsStore.createIndex('expirationDate', 'expirationDate', { unique: false });
      if (!productsStore.indexNames.contains('updatedAt')) productsStore.createIndex('updatedAt', 'updatedAt', { unique: false });

      let outboxStore;
      if (!db.objectStoreNames.contains(OUTBOX)) {
        outboxStore = db.createObjectStore(OUTBOX, { keyPath: 'queueId', autoIncrement: true });
      } else {
        outboxStore = transaction.objectStore(OUTBOX);
      }
      if (!outboxStore.indexNames.contains('ownerId')) outboxStore.createIndex('ownerId', 'ownerId', { unique: false });
      if (!outboxStore.indexNames.contains('productId')) outboxStore.createIndex('productId', 'productId', { unique: false });

      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });

      // Existing records from pre-cloud versions are isolated in local-only mode.
      if (event.oldVersion > 0 && event.oldVersion < 3) {
        const cursorRequest = productsStore.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const value = cursor.value;
          if (!value.ownerId) {
            value.ownerId = 'local';
            value.syncStatus = value.syncStatus || 'local';
            cursor.update(value);
          }
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another Fridger tab. Close other tabs and reload.'));
  });
  return databasePromise;
}

export async function initializeStorage() {
  await openDatabase();
  await importLegacyLocalStorage();
}

export async function getAllProducts(ownerId) {
  const db = await openDatabase();
  const transaction = db.transaction(PRODUCTS, 'readonly');
  const index = transaction.objectStore(PRODUCTS).index('ownerId');
  const values = await requestToPromise(index.getAll(ownerId));
  await transactionDone(transaction);
  return values.sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)));
}

export async function getProduct(id) {
  const db = await openDatabase();
  const transaction = db.transaction(PRODUCTS, 'readonly');
  const value = await requestToPromise(transaction.objectStore(PRODUCTS).get(id));
  await transactionDone(transaction);
  return value || null;
}

export async function putProduct(product) {
  const db = await openDatabase();
  const transaction = db.transaction(PRODUCTS, 'readwrite');
  transaction.objectStore(PRODUCTS).put(product);
  await transactionDone(transaction);
  return product;
}

export async function deleteProduct(id) {
  const db = await openDatabase();
  const transaction = db.transaction(PRODUCTS, 'readwrite');
  transaction.objectStore(PRODUCTS).delete(id);
  await transactionDone(transaction);
}

export async function clearProducts(ownerId) {
  const db = await openDatabase();
  const transaction = db.transaction(PRODUCTS, 'readwrite');
  const index = transaction.objectStore(PRODUCTS).index('ownerId');
  const cursorRequest = index.openCursor(IDBKeyRange.only(ownerId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
  await transactionDone(transaction);
}

export async function findBatch(ownerId, barcode, expirationDate) {
  if (!barcode) return null;
  const products = await getAllProducts(ownerId);
  return products.find((product) => product.barcode === barcode && (product.expirationDate || null) === (expirationDate || null)) || null;
}

export async function enqueueOperation(operation) {
  const db = await openDatabase();

  // Compact older operations first in a separate transaction. Keeping the add
  // separate prevents a live cursor from accidentally seeing and deleting the
  // newly queued replacement operation.
  if (operation.productId) {
    const cleanupTransaction = db.transaction(OUTBOX, 'readwrite');
    const index = cleanupTransaction.objectStore(OUTBOX).index('productId');
    const cursorRequest = index.openCursor(IDBKeyRange.only(operation.productId));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      if (cursor.value.ownerId === operation.ownerId) cursor.delete();
      cursor.continue();
    };
    await transactionDone(cleanupTransaction);
  }

  const addTransaction = db.transaction(OUTBOX, 'readwrite');
  addTransaction.objectStore(OUTBOX).add({ ...operation, createdAt: nowIso() });
  await transactionDone(addTransaction);
}

export async function getOutbox(ownerId) {
  const db = await openDatabase();
  const transaction = db.transaction(OUTBOX, 'readonly');
  const values = await requestToPromise(transaction.objectStore(OUTBOX).index('ownerId').getAll(ownerId));
  await transactionDone(transaction);
  return values.sort((a, b) => a.queueId - b.queueId);
}

export async function deleteOutboxItem(queueId) {
  const db = await openDatabase();
  const transaction = db.transaction(OUTBOX, 'readwrite');
  transaction.objectStore(OUTBOX).delete(queueId);
  await transactionDone(transaction);
}

export async function clearOutbox(ownerId) {
  const db = await openDatabase();
  const transaction = db.transaction(OUTBOX, 'readwrite');
  const index = transaction.objectStore(OUTBOX).index('ownerId');
  const cursorRequest = index.openCursor(IDBKeyRange.only(ownerId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
  await transactionDone(transaction);
}

async function getMeta(key) {
  const db = await openDatabase();
  const transaction = db.transaction(META, 'readonly');
  const value = await requestToPromise(transaction.objectStore(META).get(key));
  await transactionDone(transaction);
  return value?.value;
}

async function setMeta(key, value) {
  const db = await openDatabase();
  const transaction = db.transaction(META, 'readwrite');
  transaction.objectStore(META).put({ key, value });
  await transactionDone(transaction);
}

async function importLegacyLocalStorage() {
  if (await getMeta('legacy-import-complete')) return;
  const keys = ['fridger_products', 'fridger-products', 'inventory', 'products'];
  for (const key of keys) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch (error) {
      console.warn('Legacy localStorage is unavailable; skipping migration.', error);
      break;
    }
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const candidates = Array.isArray(parsed) ? parsed : parsed.products;
      if (!Array.isArray(candidates)) continue;
      for (const candidate of candidates) {
        const product = normalizeProduct(candidate);
        if (!product.name) continue;
        await putProduct({
          ...product,
          id: candidate.id || createId(),
          ownerId: 'local',
          syncStatus: 'local'
        });
      }
    } catch (error) {
      console.warn(`Could not import legacy key ${key}.`, error);
    }
  }
  await setMeta('legacy-import-complete', true);
}
