import { CONFIG, isSupabaseConfigured } from './config.js';
import { CameraController, CameraError } from './camera.js';
import { BarcodeScanner } from './barcode-scanner.js';
import { ExpirationScanner } from './expiration-scanner.js';
import { lookupProductByBarcode } from './product-api.js';
import { initializeStorage } from './storage.js';
import {
  getCurrentSession,
  initializeSupabase,
  onAuthStateChange,
  signIn,
  signOut,
  signUp
} from './supabase-client.js';
import { InventoryRepository } from './sync.js';
import { backupPreviewText, exportCsv, exportJson, exportXlsx } from './export.js';
import { filterAndSortProducts, renderInventoryCards, renderInventoryTable } from './inventory-view.js';
import { debounce, escapeHtml, formatDate, formatDateTime, normalizeBarcode, setButtonBusy } from './utils.js';
import { isValidDateKey, validateBackup, validateProduct } from './validation.js';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const mainNav = document.querySelector('.primary-nav');
const navButtons = [...document.querySelectorAll('[data-view]')];
const stepItems = [...document.querySelectorAll('#stepper [data-step]')];

const camera = new CameraController();
const barcodeScanner = new BarcodeScanner();
const expirationScanner = new ExpirationScanner();
const repository = new InventoryRepository();

const state = {
  configured: isSupabaseConfigured(),
  localMode: false,
  session: null,
  activeView: 'scanner',
  activeStep: 1,
  currentProduct: null,
  scanTimer: null,
  scanInterval: null,
  barcodeHandling: false,
  expirationHandling: false,
  saving: false,
  products: [],
  importPayload: null,
  workflowToken: 0,
  authUnsubscribe: null
};

bootstrap().catch((error) => {
  console.error('Fridger failed to initialize.', error);
  showToast(`Fridger could not start: ${error.message}`, true);
});

async function bootstrap() {
  bindEvents();
  await initializeStorage();
  registerServiceWorker();
  updateConnectionBadge();

  repository.addEventListener('changed', refreshInventory);
  repository.addEventListener('syncstate', (event) => updateConnectionBadge(event.detail.state));
  repository.addEventListener('syncerror', (event) => {
    updateConnectionBadge('error');
    showToast(`Cloud sync failed. Changes remain cached locally. ${event.detail.error.message}`, true);
  });

  if (!state.configured) {
    showGate('setup');
    return;
  }

  await initializeSupabase();
  const session = await getCurrentSession();
  state.authUnsubscribe = await onAuthStateChange((_event, nextSession) => handleSession(nextSession));
  await handleSession(session);
}

function bindEvents() {
  navButtons.forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));

  elements.continueLocalButton.addEventListener('click', async () => {
    state.localMode = true;
    await repository.setUser(null);
    showApplication();
  });

  elements.authForm.addEventListener('submit', handleSignIn);
  elements.signUpButton.addEventListener('click', handleSignUp);
  elements.signOutButton.addEventListener('click', handleSignOut);
  elements.accountButton.addEventListener('click', openAccountDialog);

  elements.startCameraButton.addEventListener('click', startBarcodeCamera);
  elements.switchCameraButton.addEventListener('click', switchBarcodeCamera);
  elements.torchButton.addEventListener('click', () => toggleTorch(elements.torchButton));
  elements.manualEntryButton.addEventListener('click', () => beginManualEntry('Manual entry selected.'));
  elements.openManualButtonTop.addEventListener('click', () => beginManualEntry('Manual entry selected.'));
  elements.backToScannerButton.addEventListener('click', resetScannerWorkflow);
  elements.productForm.addEventListener('submit', handleProductReview);

  elements.startExpirationButton.addEventListener('click', startExpirationScan);
  elements.scanExpirationAgainButton.addEventListener('click', startExpirationScan);
  elements.expirationTorchButton.addEventListener('click', () => toggleTorch(elements.expirationTorchButton));
  elements.useExpirationButton.addEventListener('click', useExpirationDate);
  elements.noExpirationButton.addEventListener('click', () => completeExpiration(null));
  elements.backToReviewButton.addEventListener('click', () => setStep(2));
  elements.backToExpirationButton.addEventListener('click', () => setStep(3));
  elements.saveProductButton.addEventListener('click', saveCurrentProduct);

  elements.inventoryManualButton.addEventListener('click', () => {
    showView('scanner');
    beginManualEntry('Manual entry selected.');
  });
  elements.inventoryScanButton.addEventListener('click', () => {
    showView('scanner');
    resetScannerWorkflow();
  });
  elements.refreshInventoryButton.addEventListener('click', manualSync);
  elements.inventorySearch.addEventListener('input', debounce(renderInventory, 120));
  elements.inventoryFilter.addEventListener('change', renderInventory);
  elements.inventorySort.addEventListener('change', renderInventory);
  elements.inventoryCards.addEventListener('click', handleInventoryAction);
  elements.inventoryTableBody.addEventListener('click', handleInventoryAction);

  elements.closeEditDialog.addEventListener('click', () => elements.editDialog.close());
  elements.cancelEditButton.addEventListener('click', () => elements.editDialog.close());
  elements.editProductForm.addEventListener('submit', saveEditedProduct);

  elements.exportCsvButton.addEventListener('click', async () => exportCsv(await repository.listProducts()));
  elements.exportXlsxButton.addEventListener('click', handleXlsxExport);
  elements.exportJsonButton.addEventListener('click', async () => exportJson(await repository.listProducts()));
  elements.importJsonInput.addEventListener('change', previewImport);
  elements.mergeImportButton.addEventListener('click', mergeImport);
  elements.replaceImportButton.addEventListener('click', replaceImport);

  window.addEventListener('online', async () => {
    updateConnectionBadge();
    try { await repository.syncNow(); } catch (error) { repository.emitSyncError(error); }
  });
  window.addEventListener('offline', updateConnectionBadge);
  window.addEventListener('hashchange', () => {
    const requested = location.hash.replace('#', '');
    if (['scanner', 'inventory', 'export'].includes(requested) && isApplicationVisible()) showView(requested, false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAllScanning();
  });
  window.addEventListener('pagehide', stopAllScanning);
}

async function handleSession(session) {
  state.session = session || null;
  if (!session) {
    await repository.setUser(null);
    showGate('auth');
    return;
  }
  await repository.setUser(session.user);
  showApplication();
  elements.accountEmail.textContent = session.user.email || 'Signed-in user';
  elements.accountSyncState.textContent = 'Your inventory synchronizes through Supabase and is cached locally for offline use.';
}

function showGate(gate) {
  state.workflowToken += 1;
  stopAllScanning();
  mainNav.hidden = true;
  elements.setupView.hidden = gate !== 'setup';
  elements.authView.hidden = gate !== 'auth';
  elements.scannerView.hidden = true;
  elements.inventoryView.hidden = true;
  elements.exportView.hidden = true;
  elements.accountButton.hidden = gate === 'setup';
}

function showApplication() {
  mainNav.hidden = false;
  elements.setupView.hidden = true;
  elements.authView.hidden = true;
  elements.accountButton.hidden = false;
  elements.accountButton.textContent = state.localMode ? 'Local mode' : 'Account';
  const requested = location.hash.replace('#', '');
  showView(['scanner', 'inventory', 'export'].includes(requested) ? requested : 'scanner', false);
  refreshInventory();
}

function isApplicationVisible() {
  return !mainNav.hidden;
}

async function handleSignIn(event) {
  event.preventDefault();
  setAuthMessage('');
  const email = elements.authEmail.value.trim();
  const password = elements.authPassword.value;
  if (!email || !password) {
    setAuthMessage('Enter your email and password.', true);
    return;
  }
  setButtonBusy(elements.signInButton, true, 'Signing in…');
  try {
    await signIn(email, password);
  } catch (error) {
    setAuthMessage(error.message, true);
  } finally {
    setButtonBusy(elements.signInButton, false);
  }
}

async function handleSignUp() {
  setAuthMessage('');
  const email = elements.authEmail.value.trim();
  const password = elements.authPassword.value;
  if (!email || password.length < 6) {
    setAuthMessage('Enter an email and a password with at least 6 characters.', true);
    return;
  }
  setButtonBusy(elements.signUpButton, true, 'Creating account…');
  try {
    const data = await signUp(email, password);
    setAuthMessage(data.session
      ? 'Account created and signed in.'
      : 'Account created. Check your email for the confirmation link, then sign in.');
  } catch (error) {
    setAuthMessage(error.message, true);
  } finally {
    setButtonBusy(elements.signUpButton, false);
  }
}

async function handleSignOut() {
  setButtonBusy(elements.signOutButton, true, 'Signing out…');
  try {
    await signOut();
    elements.accountDialog.close();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setButtonBusy(elements.signOutButton, false);
  }
}

function setAuthMessage(message, error = false) {
  elements.authMessage.hidden = !message;
  elements.authMessage.textContent = message;
  elements.authMessage.className = `message${error ? ' message-error' : ''}`;
}

function openAccountDialog() {
  if (state.localMode) {
    elements.accountEmail.textContent = 'Local-only mode';
    elements.accountSyncState.textContent = 'Products are stored in this browser only. Configure Supabase to synchronize devices.';
    elements.signOutButton.hidden = true;
  } else {
    elements.signOutButton.hidden = false;
  }
  elements.accountDialog.showModal();
}

async function showView(view, updateHash = true) {
  if (!['scanner', 'inventory', 'export'].includes(view)) return;
  if (state.activeView === 'scanner' && view !== 'scanner') {
    state.workflowToken += 1;
    await stopAllScanning();
  }
  state.activeView = view;
  elements.scannerView.hidden = view !== 'scanner';
  elements.inventoryView.hidden = view !== 'inventory';
  elements.exportView.hidden = view !== 'export';
  navButtons.forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle('is-active', active);
    button.toggleAttribute('aria-current', active);
  });
  if (updateHash) history.replaceState(null, '', `#${view}`);
  if (view === 'inventory') await refreshInventory();
}

function setStep(step) {
  state.activeStep = step;
  const stepSections = [elements.scanStep, elements.reviewStep, elements.expirationStep, elements.confirmStep];
  stepSections.forEach((section, index) => { section.hidden = index + 1 !== step; });
  stepItems.forEach((item) => {
    const number = Number(item.dataset.step);
    item.classList.toggle('is-active', number === step);
    item.classList.toggle('is-complete', number < step);
  });
  if (step !== 1) stopBarcodeOnly();
  if (step !== 3) stopExpirationOnly();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function startBarcodeCamera() {
  clearMessage(elements.lookupMessage);
  setButtonBusy(elements.startCameraButton, true, 'Starting camera…');
  clearCameraError();
  try {
    const capabilities = await camera.start(elements.cameraVideo);
    elements.cameraPlaceholder.hidden = true;
    updateCameraControls(capabilities, elements.switchCameraButton, elements.torchButton);
    await startBarcodeDetection();
  } catch (error) {
    await barcodeScanner.stop();
    await camera.stop();
    elements.cameraPlaceholder.hidden = false;
    showCameraError(error);
  } finally {
    setButtonBusy(elements.startCameraButton, false);
    elements.startCameraButton.textContent = camera.stream ? 'Restart Camera' : 'Start Camera';
  }
}

async function switchBarcodeCamera() {
  setButtonBusy(elements.switchCameraButton, true, 'Switching…');
  try {
    await barcodeScanner.stop();
    const capabilities = await camera.switchCamera(elements.cameraVideo);
    updateCameraControls(capabilities, elements.switchCameraButton, elements.torchButton);
    await startBarcodeDetection();
  } catch (error) {
    await barcodeScanner.stop();
    await camera.stop();
    elements.cameraPlaceholder.hidden = false;
    showCameraError(error);
  } finally {
    setButtonBusy(elements.switchCameraButton, false);
  }
}

async function startBarcodeDetection() {
  state.barcodeHandling = false;
  startScanCountdown();
  elements.scanStatus.textContent = 'Scanning for EAN-13, EAN-8, UPC-A, or UPC-E…';
  await barcodeScanner.start({
    video: elements.cameraVideo,
    stream: camera.stream,
    onMode: (message) => console.info(message),
    onResult: handleBarcodeDetected
  });
}

async function handleBarcodeDetected(code) {
  if (state.barcodeHandling) return;
  const workflowToken = state.workflowToken;
  state.barcodeHandling = true;
  stopScanCountdown();
  await barcodeScanner.stop();
  navigator.vibrate?.(90);
  elements.scanStatus.textContent = `Barcode ${code} detected. Looking up product…`;

  const result = await lookupProductByBarcode(code);
  if (workflowToken !== state.workflowToken) return;
  await camera.stop();
  elements.cameraPlaceholder.hidden = false;
  updateCameraControls({}, elements.switchCameraButton, elements.torchButton);

  if (result.found) {
    state.currentProduct = result.product;
    fillProductForm(result.product);
    showMessage(elements.lookupMessage, 'Product found in Open Food Facts. Check the German product information before continuing.');
  } else {
    state.currentProduct = emptyProduct({ barcode: code, source: 'barcode' });
    fillProductForm(state.currentProduct);
    const lookupText = result.reason === 'network'
      ? 'The barcode was read, but the product database could not be reached. Enter the product name manually.'
      : 'The barcode was not found. Enter the product name manually.';
    showMessage(elements.lookupMessage, lookupText, result.reason === 'network' ? 'warning' : '');
  }
  setStep(2);
}

function startScanCountdown() {
  stopScanCountdown();
  const duration = CONFIG.BARCODE_SCAN_SECONDS * 1000;
  const started = performance.now();
  elements.scanProgressWrap.hidden = false;
  const update = () => {
    const elapsed = performance.now() - started;
    const fraction = Math.min(1, elapsed / duration);
    elements.scanProgress.style.width = `${fraction * 100}%`;
    const remaining = Math.max(0, Math.ceil((duration - elapsed) / 1000));
    elements.scanCountdown.textContent = `${remaining} second${remaining === 1 ? '' : 's'} remaining`;
  };
  update();
  state.scanInterval = setInterval(update, 100);
  state.scanTimer = setTimeout(() => beginManualEntry('No barcode was detected. Enter the product name manually.'), duration);
}

function stopScanCountdown() {
  clearTimeout(state.scanTimer);
  clearInterval(state.scanInterval);
  state.scanTimer = null;
  state.scanInterval = null;
  elements.scanProgressWrap.hidden = true;
  elements.scanProgress.style.width = '0%';
}

async function beginManualEntry(message = '') {
  state.workflowToken += 1;
  await stopAllScanning();
  state.currentProduct = emptyProduct();
  fillProductForm(state.currentProduct);
  if (message) showMessage(elements.lookupMessage, message);
  setStep(2);
}

function emptyProduct(overrides = {}) {
  return {
    name: '',
    brand: '',
    category: '',
    quantity: 1,
    unit: '',
    barcode: '',
    expirationDate: null,
    productImageUrl: '',
    source: 'manual',
    ...overrides
  };
}

function fillProductForm(product) {
  elements.productName.value = product.name || '';
  elements.productQuantity.value = Number(product.quantity) || 1;
  elements.productUnit.value = product.unit || '';
  elements.productBrand.value = product.brand || '';
  elements.productCategory.value = product.category || '';
  elements.productBarcode.value = product.barcode || '';
  elements.productImageUrl.value = product.productImageUrl || '';
  elements.productSource.value = product.source === 'barcode' ? 'barcode' : 'manual';
  elements.productImagePreview.hidden = !product.productImageUrl;
  elements.productImagePreview.src = product.productImageUrl || '';
  elements.productImagePreview.alt = product.productImageUrl ? `Product image for ${product.name || 'scanned product'}` : '';
  clearMessage(elements.productFormError);
}

function handleProductReview(event) {
  event.preventDefault();
  const candidate = {
    ...state.currentProduct,
    name: elements.productName.value,
    quantity: elements.productQuantity.value,
    unit: elements.productUnit.value,
    brand: elements.productBrand.value,
    category: elements.productCategory.value,
    barcode: elements.productBarcode.value,
    productImageUrl: elements.productImageUrl.value,
    source: elements.productSource.value
  };
  const validation = validateProduct(candidate);
  if (!validation.valid) {
    showMessage(elements.productFormError, validation.errors.join(' '), 'error');
    return;
  }
  state.currentProduct = { ...state.currentProduct, ...validation.product };
  elements.expirationDate.value = state.currentProduct.expirationDate || '';
  clearMessage(elements.expirationMessage);
  setStep(3);
}

async function startExpirationScan() {
  if (state.expirationHandling) return;
  state.expirationHandling = true;
  await stopExpirationOnly();
  setButtonBusy(elements.startExpirationButton, true, 'Starting camera…');
  setButtonBusy(elements.scanExpirationAgainButton, true, 'Scanning…');
  clearMessage(elements.expirationMessage);
  try {
    const capabilities = await camera.start(elements.expirationVideo);
    elements.expirationPlaceholder.hidden = true;
    updateCameraControls(capabilities, null, elements.expirationTorchButton);
    elements.ocrProgressWrap.hidden = false;
    elements.ocrProgress.style.width = '0%';
    const detected = await expirationScanner.start({
      video: elements.expirationVideo,
      onProgress: (percent) => { elements.ocrProgress.style.width = `${percent}%`; },
      onStatus: (message) => { elements.ocrStatus.textContent = message; },
      onDate: (result) => {
        elements.expirationDate.value = result.dateKey;
        showMessage(elements.expirationMessage, `Detected ${formatDate(result.dateKey)}. Check it before continuing.`);
      }
    });
    if (!detected) showMessage(elements.expirationMessage, 'No reliable full date was found. Enter the date manually or choose No expiration date.', 'warning');
  } catch (error) {
    const message = error instanceof CameraError ? error.userMessage : `Expiration scan failed: ${error.message}`;
    showMessage(elements.expirationMessage, `${message} You can still enter the date manually.`, 'warning');
  } finally {
    await camera.stop();
    elements.expirationPlaceholder.hidden = false;
    elements.ocrProgressWrap.hidden = true;
    updateCameraControls({}, null, elements.expirationTorchButton);
    setButtonBusy(elements.startExpirationButton, false);
    setButtonBusy(elements.scanExpirationAgainButton, false);
    elements.startExpirationButton.textContent = 'Scan expiration date';
    state.expirationHandling = false;
  }
}

function useExpirationDate() {
  const value = elements.expirationDate.value;
  if (value && !isValidDateKey(value)) {
    showMessage(elements.expirationMessage, 'Enter a valid calendar date.', 'error');
    return;
  }
  completeExpiration(value || null);
}

function completeExpiration(dateKey) {
  state.currentProduct = { ...state.currentProduct, expirationDate: dateKey };
  renderProductSummary();
  setStep(4);
}

function renderProductSummary() {
  const product = state.currentProduct;
  const rows = [
    ['Product name', product.name],
    ['Quantity', `${product.quantity}${product.unit ? ` ${product.unit}` : ''}`],
    ['Brand', product.brand || '—'],
    ['Category', product.category || '—'],
    ['Barcode', product.barcode || '—'],
    ['Expiration date', product.expirationDate ? formatDate(product.expirationDate) : 'No expiration date'],
    ['Source', product.source === 'barcode' ? 'Barcode scan' : 'Manual entry'],
    ['Date added', formatDateTime(new Date().toISOString())]
  ];
  elements.productSummary.innerHTML = `<dl>${rows.map(([label, value]) => `
    <div class="summary-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`;
  clearMessage(elements.saveMessage);
}

async function saveCurrentProduct() {
  if (state.saving) return;
  const validation = validateProduct(state.currentProduct || {});
  if (!validation.valid) {
    showMessage(elements.saveMessage, validation.errors.join(' '), 'error');
    return;
  }

  state.saving = true;
  setButtonBusy(elements.saveProductButton, true, 'Saving…');
  try {
    const product = validation.product;
    const existingBatch = product.barcode
      ? await repository.findBatch(normalizeBarcode(product.barcode), product.expirationDate)
      : null;

    if (existingBatch) {
      const confirmed = await askConfirmation({
        title: 'Increase existing quantity?',
        text: `${existingBatch.name} already exists with the same barcode and expiration date. Increase its quantity from ${existingBatch.quantity} to ${existingBatch.quantity + product.quantity}?`,
        acceptLabel: 'Increase quantity'
      });
      if (!confirmed) return;
      await repository.increaseQuantity(existingBatch.id, product.quantity);
      showToast(`Quantity increased to ${existingBatch.quantity + product.quantity}.`);
    } else {
      await repository.addProduct(product);
      showToast(`${product.name} was added to the inventory.`);
    }

    showMessage(elements.saveMessage, 'Saved successfully. The scanner is ready for the next product.');
    setTimeout(resetScannerWorkflow, 650);
  } catch (error) {
    showMessage(elements.saveMessage, `Product could not be saved: ${error.message}`, 'error');
  } finally {
    state.saving = false;
    setButtonBusy(elements.saveProductButton, false);
  }
}

async function resetScannerWorkflow() {
  state.workflowToken += 1;
  await stopAllScanning();
  state.currentProduct = null;
  state.barcodeHandling = false;
  elements.productForm.reset();
  elements.productQuantity.value = '1';
  elements.cameraPlaceholder.hidden = false;
  elements.expirationPlaceholder.hidden = false;
  elements.scanStatus.textContent = 'Start the rear camera and hold an EAN or UPC barcode in view.';
  clearMessage(elements.lookupMessage);
  clearMessage(elements.productFormError);
  clearMessage(elements.expirationMessage);
  clearMessage(elements.saveMessage);
  clearCameraError();
  updateCameraControls({}, elements.switchCameraButton, elements.torchButton);
  updateCameraControls({}, null, elements.expirationTorchButton);
  setStep(1);
}

async function refreshInventory() {
  state.products = await repository.listProducts();
  elements.inventoryCount.textContent = String(state.products.length);
  renderInventory();
}

function renderInventory() {
  const visible = filterAndSortProducts(state.products, {
    query: elements.inventorySearch.value,
    filter: elements.inventoryFilter.value,
    sort: elements.inventorySort.value
  });
  elements.inventoryEmpty.hidden = visible.length > 0;
  elements.inventoryTableWrap.hidden = visible.length === 0;
  renderInventoryCards(elements.inventoryCards, visible);
  renderInventoryTable(elements.inventoryTableBody, visible);
}

async function manualSync() {
  setButtonBusy(elements.refreshInventoryButton, true, 'Syncing…');
  try {
    await repository.syncNow();
    showToast(state.session ? 'Inventory synchronized.' : 'Local inventory refreshed.');
  } catch (error) {
    showToast(`Sync failed: ${error.message}`, true);
  } finally {
    setButtonBusy(elements.refreshInventoryButton, false);
  }
}

async function handleInventoryAction(event) {
  const button = event.target.closest('[data-action][data-id]');
  if (!button) return;
  const product = await repository.getProduct(button.dataset.id);
  if (!product) return;
  if (button.dataset.action === 'edit') openEditDialog(product);
  if (button.dataset.action === 'delete') {
    const confirmed = await askConfirmation({
      title: 'Remove product?',
      text: `Remove ${product.name} from the inventory? This removes it on every synchronized device.`,
      acceptLabel: 'Remove',
      danger: true
    });
    if (confirmed) {
      await repository.deleteProduct(product.id);
      showToast(`${product.name} was removed.`);
    }
  }
}

function openEditDialog(product) {
  elements.editProductId.value = product.id;
  elements.editName.value = product.name;
  elements.editQuantity.value = product.quantity;
  elements.editUnit.value = product.unit || '';
  elements.editBrand.value = product.brand || '';
  elements.editCategory.value = product.category || '';
  elements.editBarcode.value = product.barcode || '';
  elements.editExpiration.value = product.expirationDate || '';
  clearMessage(elements.editError);
  elements.editDialog.showModal();
}

async function saveEditedProduct(event) {
  event.preventDefault();
  const id = elements.editProductId.value;
  const existing = await repository.getProduct(id);
  if (!existing) {
    showMessage(elements.editError, 'Product no longer exists.', 'error');
    return;
  }
  const candidate = {
    ...existing,
    name: elements.editName.value,
    quantity: elements.editQuantity.value,
    unit: elements.editUnit.value,
    brand: elements.editBrand.value,
    category: elements.editCategory.value,
    barcode: elements.editBarcode.value,
    expirationDate: elements.editExpiration.value || null
  };
  const validation = validateProduct(candidate);
  if (!validation.valid) {
    showMessage(elements.editError, validation.errors.join(' '), 'error');
    return;
  }

  const matchingBatch = validation.product.barcode
    ? await repository.findBatch(validation.product.barcode, validation.product.expirationDate)
    : null;
  if (matchingBatch && matchingBatch.id !== id) {
    const merge = await askConfirmation({
      title: 'Merge matching batches?',
      text: `Another entry has the same barcode and expiration date. Add this quantity to ${matchingBatch.name} and remove the edited entry?`,
      acceptLabel: 'Merge quantities'
    });
    if (!merge) return;
    await repository.increaseQuantity(matchingBatch.id, validation.product.quantity);
    await repository.deleteProduct(id);
  } else {
    await repository.updateProduct(id, validation.product);
  }
  elements.editDialog.close();
  showToast('Product updated.');
}

async function handleXlsxExport() {
  setButtonBusy(elements.exportXlsxButton, true, 'Preparing Excel…');
  try {
    await exportXlsx(await repository.listProducts());
  } catch (error) {
    showToast(`Excel export failed: ${error.message}`, true);
  } finally {
    setButtonBusy(elements.exportXlsxButton, false);
  }
}

async function previewImport() {
  state.importPayload = null;
  elements.importActions.hidden = true;
  elements.importPreview.hidden = true;
  clearMessage(elements.importMessage);
  const file = elements.importJsonInput.files?.[0];
  if (!file) return;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('Backup file is too large.');
    const payload = JSON.parse(await file.text());
    const validation = validateBackup(payload);
    if (!validation.valid) {
      showMessage(elements.importMessage, validation.errors.slice(0, 8).join(' '), 'error');
      return;
    }
    state.importPayload = { payload, products: validation.products };
    elements.importPreview.hidden = false;
    elements.importPreview.textContent = backupPreviewText(payload, validation.products);
    elements.importActions.hidden = false;
  } catch (error) {
    showMessage(elements.importMessage, `Backup could not be read: ${error.message}`, 'error');
  }
}

async function mergeImport() {
  if (!state.importPayload) return;
  setButtonBusy(elements.mergeImportButton, true, 'Merging…');
  try {
    await repository.mergeImportedProducts(state.importPayload.products);
    showMessage(elements.importMessage, `${state.importPayload.products.length} products were merged into the inventory.`);
    clearImportSelection();
  } catch (error) {
    showMessage(elements.importMessage, `Import failed: ${error.message}`, 'error');
  } finally {
    setButtonBusy(elements.mergeImportButton, false);
  }
}

async function replaceImport() {
  if (!state.importPayload) return;
  const confirmed = await askConfirmation({
    title: 'Replace complete inventory?',
    text: `This will remove the current inventory and replace it with ${state.importPayload.products.length} products from the backup on every synchronized device.`,
    acceptLabel: 'Replace inventory',
    danger: true
  });
  if (!confirmed) return;
  setButtonBusy(elements.replaceImportButton, true, 'Replacing…');
  try {
    await repository.replaceAllProducts(state.importPayload.products);
    showMessage(elements.importMessage, 'The complete inventory was replaced from the backup.');
    clearImportSelection();
  } catch (error) {
    showMessage(elements.importMessage, `Import failed: ${error.message}`, 'error');
  } finally {
    setButtonBusy(elements.replaceImportButton, false);
  }
}

function clearImportSelection() {
  state.importPayload = null;
  elements.importJsonInput.value = '';
  elements.importPreview.hidden = true;
  elements.importActions.hidden = true;
}

async function askConfirmation({ title, text, acceptLabel = 'Confirm', danger = false }) {
  elements.confirmDialogTitle.textContent = title;
  elements.confirmDialogText.textContent = text;
  elements.confirmDialogAccept.textContent = acceptLabel;
  elements.confirmDialogAccept.className = `button ${danger ? 'button-danger' : 'button-primary'}`;
  elements.confirmDialog.returnValue = 'cancel';
  elements.confirmDialog.showModal();
  return new Promise((resolve) => {
    elements.confirmDialog.addEventListener('close', () => resolve(elements.confirmDialog.returnValue === 'default'), { once: true });
  });
}

async function toggleTorch(button) {
  try {
    const enabled = await camera.toggleTorch();
    button.textContent = enabled ? 'Turn light off' : 'Turn light on';
  } catch (error) {
    showToast(error.message, true);
  }
}

function updateCameraControls(capabilities, switchButton, torchButton) {
  if (switchButton) switchButton.hidden = !capabilities.canSwitch;
  if (torchButton) {
    torchButton.hidden = !capabilities.canTorch;
    torchButton.textContent = 'Turn light on';
  }
}

function showCameraError(error) {
  const cameraError = error instanceof CameraError ? error : new CameraError('The camera could not be opened.', error);
  elements.scanStatus.textContent = cameraError.userMessage;
  elements.cameraDebug.hidden = false;
  elements.cameraDebugText.textContent = cameraError.debugText;
}

function clearCameraError() {
  elements.cameraDebug.hidden = true;
  elements.cameraDebugText.textContent = '';
}

async function stopBarcodeOnly() {
  stopScanCountdown();
  await barcodeScanner.stop();
  if (camera.video === elements.cameraVideo) {
    await camera.stop();
    elements.cameraPlaceholder.hidden = false;
  }
}

async function stopExpirationOnly() {
  await expirationScanner.stop();
  if (camera.video === elements.expirationVideo) {
    await camera.stop();
    elements.expirationPlaceholder.hidden = false;
  }
}

async function stopAllScanning() {
  stopScanCountdown();
  await barcodeScanner.stop();
  await expirationScanner.stop();
  await camera.stop();
  elements.cameraPlaceholder.hidden = false;
  elements.expirationPlaceholder.hidden = false;
}

function showMessage(element, message, type = '') {
  element.hidden = false;
  element.textContent = message;
  element.className = `message${type === 'error' ? ' message-error' : type === 'warning' ? ' message-warning' : ''}`;
}

function clearMessage(element) {
  element.hidden = true;
  element.textContent = '';
}

function showToast(message, error = false) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  if (error) toast.style.background = '#7e2020';
  toast.textContent = message;
  elements.toastRegion.append(toast);
  setTimeout(() => toast.remove(), 4200);
}

function updateConnectionBadge(syncState = '') {
  const badge = elements.connectionBadge;
  badge.className = 'badge';
  if (state.localMode || !state.configured) {
    badge.textContent = 'Local only';
    badge.classList.add('is-warning');
    return;
  }
  if (!navigator.onLine) {
    badge.textContent = 'Offline – cached';
    badge.classList.add('is-warning');
    return;
  }
  if (syncState === 'syncing') {
    badge.textContent = 'Synchronizing…';
    badge.classList.add('is-warning');
    return;
  }
  if (syncState === 'error') {
    badge.textContent = 'Sync issue';
    badge.classList.add('is-error');
    return;
  }
  badge.textContent = state.session ? 'Cloud synced' : 'Online';
  badge.classList.add('is-online');
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./service-worker.js').catch((error) => console.warn('Service worker registration failed.', error));
  }
}
