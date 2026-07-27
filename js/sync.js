import { CONFIG, isSupabaseConfigured } from './config.js';
import {
  clearOutbox,
  clearProducts,
  deleteOutboxItem,
  deleteProduct as deleteLocalProduct,
  enqueueOperation,
  findBatch as findLocalBatch,
  getAllProducts,
  getOutbox,
  getProduct,
  putProduct
} from './storage.js';
import { createId, nowIso } from './utils.js';
import { normalizeProduct } from './validation.js';
import { getSupabase, productToRow, rowToProduct } from './supabase-client.js';

export class InventoryRepository extends EventTarget {
  constructor() {
    super();
    this.user = null;
    this.ownerId = 'local';
    this.realtimeChannel = null;
    this.syncPromise = null;
  }

  async setUser(user) {
    await this.unsubscribeRealtime();
    this.user = user || null;
    this.ownerId = user?.id || 'local';
    if (user) {
      await this.flushOutbox();
      await this.pullFromCloud();
      await this.subscribeRealtime();
    }
    this.emitChanged();
  }

  async listProducts() {
    return getAllProducts(this.ownerId);
  }

  async getProduct(id) {
    const product = await getProduct(id);
    return product?.ownerId === this.ownerId ? product : null;
  }

  async findBatch(barcode, expirationDate) {
    return findLocalBatch(this.ownerId, barcode, expirationDate);
  }

  async addProduct(input) {
    const timestamp = nowIso();
    const normalized = normalizeProduct(input);
    const product = {
      ...normalized,
      id: input.id || createId(),
      ownerId: this.ownerId,
      addedAt: input.addedAt || timestamp,
      updatedAt: timestamp,
      syncStatus: this.user ? 'pending' : 'local'
    };
    await putProduct(product);
    if (this.user) await enqueueOperation({ type: 'upsert', ownerId: this.ownerId, productId: product.id, product });
    this.emitChanged();
    this.flushOutbox().catch((error) => this.emitSyncError(error));
    return product;
  }

  async updateProduct(id, changes) {
    const existing = await this.getProduct(id);
    if (!existing) throw new Error('Product was not found.');
    const normalized = normalizeProduct({ ...existing, ...changes, id });
    const product = {
      ...existing,
      ...normalized,
      id,
      ownerId: this.ownerId,
      addedAt: existing.addedAt,
      updatedAt: nowIso(),
      syncStatus: this.user ? 'pending' : 'local'
    };
    await putProduct(product);
    if (this.user) await enqueueOperation({ type: 'upsert', ownerId: this.ownerId, productId: id, product });
    this.emitChanged();
    this.flushOutbox().catch((error) => this.emitSyncError(error));
    return product;
  }

  async increaseQuantity(id, amount) {
    const existing = await this.getProduct(id);
    if (!existing) throw new Error('Existing batch was not found.');
    return this.updateProduct(id, { quantity: existing.quantity + amount });
  }

  async deleteProduct(id) {
    const existing = await this.getProduct(id);
    if (!existing) return;
    await deleteLocalProduct(id);
    if (this.user) await enqueueOperation({ type: 'delete', ownerId: this.ownerId, productId: id });
    this.emitChanged();
    this.flushOutbox().catch((error) => this.emitSyncError(error));
  }

  async mergeImportedProducts(products) {
    for (const candidate of products) {
      const existing = candidate.id ? await this.getProduct(candidate.id) : null;
      if (existing) {
        await this.updateProduct(existing.id, candidate);
      } else {
        await this.addProduct({ ...candidate, id: candidate.id || createId() });
      }
    }
    await this.flushOutbox();
  }

  async replaceAllProducts(products) {
    await clearProducts(this.ownerId);
    if (this.user) {
      await clearOutbox(this.ownerId);
      await enqueueOperation({ type: 'clear', ownerId: this.ownerId });
    }
    for (const candidate of products) {
      const timestamp = nowIso();
      const product = {
        ...normalizeProduct(candidate),
        id: candidate.id || createId(),
        ownerId: this.ownerId,
        addedAt: candidate.addedAt || timestamp,
        updatedAt: timestamp,
        syncStatus: this.user ? 'pending' : 'local'
      };
      await putProduct(product);
      if (this.user) await enqueueOperation({ type: 'upsert', ownerId: this.ownerId, productId: product.id, product });
    }
    this.emitChanged();
    await this.flushOutbox();
  }

  async syncNow() {
    if (!this.user) {
      this.emitChanged();
      return;
    }
    await this.flushOutbox();
    await this.pullFromCloud();
  }

  async flushOutbox() {
    if (!this.user || !navigator.onLine || !isSupabaseConfigured()) return;
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = this.performFlush();
    try {
      await this.syncPromise;
    } finally {
      this.syncPromise = null;
    }
  }

  async performFlush() {
    const client = getSupabase();
    if (!client) return;
    this.emitSyncState('syncing');

    // New operations can be queued while a flush is already running. Keep
    // reading the outbox until it is truly empty so rapid scans/imports do not
    // leave changes waiting indefinitely.
    while (true) {
      const operations = await getOutbox(this.ownerId);
      if (!operations.length) break;

      for (const operation of operations) {
        if (operation.type === 'clear') {
          const { error } = await client.from('products').delete().eq('user_id', this.user.id);
          if (error) throw error;
        } else if (operation.type === 'delete') {
          const { error } = await client.from('products').delete().eq('id', operation.productId).eq('user_id', this.user.id);
          if (error) throw error;
        } else if (operation.type === 'upsert') {
          const current = await getProduct(operation.productId);
          if (!current || current.ownerId !== this.ownerId) {
            await deleteOutboxItem(operation.queueId);
            continue;
          }
          const { data, error } = await client
            .from('products')
            .upsert(productToRow(current, this.user.id), { onConflict: 'id' })
            .select()
            .single();
          if (error) throw error;
          await putProduct(rowToProduct(data, this.ownerId));
        }
        await deleteOutboxItem(operation.queueId);
      }
    }
    this.emitSyncState('synced');
    this.emitChanged();
  }

  async pullFromCloud() {
    if (!this.user || !navigator.onLine) return;
    const client = getSupabase();
    if (!client) return;
    this.emitSyncState('syncing');
    const { data, error } = await client.from('products').select('*').order('added_at', { ascending: false });
    if (error) throw error;

    const pendingOperations = await getOutbox(this.ownerId);
    const pendingIds = new Set(pendingOperations.map((item) => item.productId).filter(Boolean));
    const cloudIds = new Set();
    for (const row of data || []) {
      cloudIds.add(row.id);
      if (!pendingIds.has(row.id)) await putProduct(rowToProduct(row, this.ownerId));
    }

    const localProducts = await getAllProducts(this.ownerId);
    for (const local of localProducts) {
      if (local.syncStatus === 'synced' && !cloudIds.has(local.id) && !pendingIds.has(local.id)) {
        await deleteLocalProduct(local.id);
      }
    }
    this.emitSyncState('synced');
    this.emitChanged();
  }

  async subscribeRealtime() {
    const client = getSupabase();
    if (!client || !this.user) return;
    const applyUpsert = async (payload) => {
      if (!payload.new) return;
      const pending = (await getOutbox(this.ownerId)).some((item) => item.productId === payload.new.id);
      if (!pending) await putProduct(rowToProduct(payload.new, this.ownerId));
      this.emitChanged();
    };

    this.realtimeChannel = client
      .channel(`fridger-products-${this.user.id}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'products',
        filter: `user_id=eq.${this.user.id}`
      }, applyUpsert)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'products',
        filter: `user_id=eq.${this.user.id}`
      }, applyUpsert)
      // Supabase Postgres Changes cannot filter DELETE events. With RLS enabled,
      // delete payloads contain only the primary key. Every client may receive
      // the UUID, but this device removes a local record only when that UUID is
      // already present in the signed-in user's cache.
      .on('postgres_changes', {
        event: 'DELETE',
        schema: 'public',
        table: 'products'
      }, async (payload) => {
        if (payload.old?.id) {
          const pendingUpsert = (await getOutbox(this.ownerId))
            .some((item) => item.productId === payload.old.id && item.type === 'upsert');
          if (!pendingUpsert) await deleteLocalProduct(payload.old.id);
        }
        this.emitChanged();
      })
      .subscribe();
  }

  async unsubscribeRealtime() {
    const client = getSupabase();
    if (client && this.realtimeChannel) await client.removeChannel(this.realtimeChannel);
    this.realtimeChannel = null;
  }

  emitChanged() {
    this.dispatchEvent(new CustomEvent('changed'));
  }

  emitSyncState(state) {
    this.dispatchEvent(new CustomEvent('syncstate', { detail: { state } }));
  }

  emitSyncError(error) {
    console.error('Inventory synchronization failed.', error);
    this.dispatchEvent(new CustomEvent('syncerror', { detail: { error } }));
  }
}
