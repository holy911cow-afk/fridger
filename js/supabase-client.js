import { CONFIG, isSupabaseConfigured } from './config.js';

let supabaseClient = null;
let supabaseModule = null;

export async function initializeSupabase() {
  if (!isSupabaseConfigured()) return null;
  if (supabaseClient) return supabaseClient;
  supabaseModule = supabaseModule || await import(CONFIG.SUPABASE_JS_URL);
  supabaseClient = supabaseModule.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });
  return supabaseClient;
}

export function getSupabase() {
  return supabaseClient;
}

export async function getCurrentSession() {
  const client = await initializeSupabase();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function signIn(email, password) {
  const client = await initializeSupabase();
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signUp(email, password) {
  const client = await initializeSupabase();
  if (!client) throw new Error('Supabase is not configured.');
  const redirectTo = new URL('./', location.href).href;
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: redirectTo }
  });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const client = await initializeSupabase();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export async function onAuthStateChange(callback) {
  const client = await initializeSupabase();
  if (!client) return () => {};
  const { data } = client.auth.onAuthStateChange((event, session) => {
    // Keep Supabase calls out of the synchronous auth callback. Current
    // supabase-js versions can deadlock when async API work is awaited here.
    setTimeout(() => {
      Promise.resolve(callback(event, session)).catch((error) => {
        console.error('Auth state handling failed.', error);
      });
    }, 0);
  });
  return () => data.subscription.unsubscribe();
}

export function productToRow(product, userId) {
  return {
    id: product.id,
    user_id: userId,
    name: product.name,
    brand: product.brand || null,
    category: product.category || null,
    quantity: product.quantity,
    unit: product.unit || null,
    barcode: product.barcode || null,
    expiration_date: product.expirationDate || null,
    added_at: product.addedAt,
    updated_at: product.updatedAt,
    product_image_url: product.productImageUrl || null,
    source: product.source,
    status: 'active',
    schema_version: product.schemaVersion
  };
}

export function rowToProduct(row, ownerId) {
  return {
    id: row.id,
    ownerId,
    name: row.name || '',
    brand: row.brand || '',
    category: row.category || '',
    quantity: Number(row.quantity) || 1,
    unit: row.unit || '',
    barcode: row.barcode || '',
    expirationDate: row.expiration_date || null,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    productImageUrl: row.product_image_url || '',
    source: row.source === 'barcode' ? 'barcode' : 'manual',
    status: 'active',
    schemaVersion: Number(row.schema_version) || 1,
    syncStatus: 'synced'
  };
}
