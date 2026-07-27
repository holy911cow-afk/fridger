# Fridger Cloud

Fridger is a mobile-first static web app for scanning Austrian and German-language food products on a phone and viewing the same inventory on a computer.

The interface is English. Product names, brands, categories, and expiration text are kept in German when that is what the package or Open Food Facts provides. Fridger does not translate product text.

## Implemented behavior

- One persistent inventory across scanning sessions.
- Supabase is the shared cloud database.
- IndexedDB is a local offline cache and pending-change queue.
- Email/password account sign-in.
- Real-time updates between signed-in devices.
- Barcode scanning for EAN-13, EAN-8, UPC-A, and UPC-E.
- Native `BarcodeDetector` when supported, with ZXing as the fallback.
- German Open Food Facts product lookup without translation.
- Manual entry requires only product name and quantity.
- Quantity means number of identical items, is a positive whole number, and defaults to `1`.
- German expiration OCR for phrases such as `Mindestens haltbar bis`, `MHD`, and `Zu verbrauchen bis`.
- Manual expiration entry and “No expiration date”.
- Same barcode + same expiration date: confirmation to increase the existing quantity.
- Same barcode + different expiration date: separate inventory entry.
- Search, sorting, filtering, editing, and removal.
- Complete-inventory CSV, XLSX, and JSON export.
- Validated JSON merge and full replacement import.

## Architecture

```text
Phone browser ─────┐
                   ├── Supabase Auth + PostgreSQL + Realtime
Computer browser ──┘
       │
       └── IndexedDB offline cache and outbox on each device
```

Supabase is authoritative when cloud synchronization is configured. IndexedDB lets a signed-in device continue saving changes while temporarily offline. Those pending changes synchronize when connectivity returns.

CSV and XLSX are export formats. JSON is the backup/restore format. They are not the live database.

## Folder structure

```text
fridger-cloud/
├── index.html
├── styles.css
├── manifest.webmanifest
├── service-worker.js
├── README.md
├── assets/
│   └── fridger-icon.svg
├── js/
│   ├── app.js
│   ├── barcode-scanner.js
│   ├── camera.js
│   ├── config.js
│   ├── expiration-scanner.js
│   ├── export.js
│   ├── inventory-view.js
│   ├── product-api.js
│   ├── storage.js
│   ├── supabase-client.js
│   ├── sync.js
│   ├── utils.js
│   └── validation.js
├── supabase/
│   └── schema.sql
└── tests/
    └── validation.test.mjs
```

## 1. Create the Supabase backend

1. Create a project at Supabase.
2. Open **SQL Editor** in the Supabase dashboard.
3. Open `supabase/schema.sql` from this project.
4. Copy the complete file into SQL Editor and run it once.

The SQL creates:

- the `products` table;
- indexes;
- an `updated_at` trigger;
- Row Level Security policies that restrict every row to its signed-in owner;
- Realtime publication for product changes.

Do not put a Supabase secret key or service-role key into this frontend.

## 2. Configure authentication URLs

In Supabase, open **Authentication → URL Configuration**.

For a GitHub Pages repository named `fridger`, use:

```text
Site URL:
https://YOUR_GITHUB_USERNAME.github.io/fridger/

Redirect URL:
https://YOUR_GITHUB_USERNAME.github.io/fridger/
```

Replace both placeholders. Add your local development URL as an additional redirect while testing, for example:

```text
http://localhost:8080/
```

Email/password authentication must be enabled. Supabase can either require email confirmation or sign new users in immediately, depending on your Auth settings.

## 3. Add the browser-safe Supabase configuration

In Supabase, copy the project URL and the browser-safe **publishable key**. Older projects may label it as the `anon` key.

Open `js/config.js` and replace:

```js
SUPABASE_URL: 'PASTE_YOUR_SUPABASE_URL_HERE',
SUPABASE_PUBLISHABLE_KEY: 'PASTE_YOUR_SUPABASE_PUBLISHABLE_KEY_HERE',
```

The publishable/anon key is designed for browser use when Row Level Security is correctly enabled. The included SQL enables RLS. Never use the secret/service-role key in GitHub or browser code.

## 4. Test locally

Do not open `index.html` directly as a `file://` page. Start a local web server so JavaScript modules and IndexedDB behave normally.

With Python:

```bash
cd fridger-cloud
python3 -m http.server 8080
```

Then open:

```text
http://localhost:8080/
```

Desktop localhost is accepted as a secure development context by modern browsers. Phone camera testing should use the deployed HTTPS GitHub Pages address.

Run the included validation tests with Node.js:

```bash
npm test
```

## 5. Deploy through the GitHub website

1. Create or open the GitHub repository that will host Fridger.
2. Choose **Add file → Upload files**.
3. Drag the contents of the `fridger-cloud` folder into the upload area. `index.html` must be at the repository root, not inside another nested folder.
4. Commit the uploaded files to `main`.
5. Open **Settings → Pages**.
6. Under **Build and deployment**, select **Deploy from a branch**.
7. Select branch `main` and folder `/ (root)`.
8. Save and wait for the Pages deployment to finish.
9. Open the HTTPS Pages address shown by GitHub.

For later updates, upload the changed files again, keep the same paths, and commit the changes.

## 6. Deploy and update with Git

First upload:

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/YOUR_REPOSITORY.git
cd YOUR_REPOSITORY

# Copy the contents of fridger-cloud into this folder.

git add .
git commit -m "Build synchronized Fridger inventory"
git push origin main
```

Later update:

```bash
cd YOUR_REPOSITORY
git pull origin main

# Replace or edit the required files.

git add .
git commit -m "Update Fridger"
git push origin main
```

If GitHub Pages is already configured for `main` and `/ (root)`, every push redeploys the site.

## Database and synchronization rules

Each database row is one product batch with one expiration date.

Example:

| Product | Barcode | Expiration date | Quantity |
|---|---|---:|---:|
| Naturjoghurt | 9012345678901 | 10.08.2026 | 4 |
| Naturjoghurt | 9012345678901 | 18.08.2026 | 2 |

When saving:

- Same barcode and same expiration date: Fridger shows the existing batch and asks to increase its quantity.
- Same barcode and different expiration date: Fridger creates another row.
- No barcode: Fridger cannot reliably identify an existing batch, so it saves a separate row.
- Nothing is merged without confirmation.
- Removing a product deletes it from the synchronized inventory.

The app does not track “consumed”, “discarded”, or removal reasons in this first version.

## Offline behavior

A user must sign in at least once with internet access. After that, the Supabase session and product mirror remain stored locally.

While temporarily offline:

- the visible inventory comes from IndexedDB;
- new products and edits are placed in a local outbox;
- removal operations are also queued;
- changes synchronize when the browser goes online again.

The local cache is still device-specific. It is the Supabase cloud copy that lets the phone and computer share data.

If `js/config.js` still contains placeholders, Fridger offers a local-only mode. Local-only records are intentionally isolated from cloud accounts. Export them as JSON before moving to the cloud version.

## Browser test checklist

### iPhone Safari

- Open the GitHub Pages HTTPS address.
- Sign in with the same account used on the computer.
- Tap **Start Camera** and allow camera access.
- Confirm the rear camera is selected where Safari permits it.
- Scan a straight EAN-13 barcode.
- Scan a barcode on a curved container from several distances and angles.
- Try **Switch camera** if more than one camera is reported.
- Try the torch button if it appears.
- Send the app to the background and confirm the camera indicator turns off.
- Save a product, close Safari, reopen it, and confirm the product remains.
- Turn on airplane mode, save a test product, reconnect, and confirm it appears on the computer.
- Test German OCR on `MHD`, `Mindestens haltbar bis`, and `Zu verbrauchen bis` labels.

### Android Chrome

- Repeat the camera permission and scanning tests.
- Test camera switching and torch controls.
- Test offline save and later synchronization.
- Verify vibration feedback after detection, if device vibration is enabled.

### Desktop Chrome

- Sign in with the same account.
- Verify products added on the phone appear without a page reload.
- Search, filter, sort, edit, and remove products.
- Export CSV and open it in Excel.
- Export XLSX and verify one `Inventory` worksheet contains the complete inventory.
- Export JSON, import it in merge mode, and test replacement using a disposable account or backup.

## Acceptance tests

1. Manual entry opens with quantity `1`.
2. A product can be saved with only name and quantity.
3. Brand, category, unit, barcode, image, and expiration date can remain empty.
4. Quantity `0`, negative values, and decimals are rejected.
5. German names such as `Joghurt`, `Käse`, and `Müsli` are preserved exactly.
6. Product text is not translated into English.
7. Same barcode + same expiration date asks to increase quantity.
8. Same barcode + different expiration date creates a separate batch.
9. Products survive reloads and new scanning sessions.
10. A phone-created product appears on the signed-in computer.
11. Offline changes remain visible locally and synchronize after reconnection.
12. Removing a product removes it from the other signed-in device.
13. CSV, XLSX, and JSON contain the complete inventory.
14. Malformed JSON is rejected before import.
15. Replacement import requires explicit confirmation.
16. Camera tracks stop when leaving the scanner, hiding the page, or closing the page.
17. OCR workers and scan timers stop after leaving their workflow step.

## Camera troubleshooting

### Safari says the camera cannot be opened

- Confirm the page address starts with `https://`.
- In iPhone Settings, check Safari camera permission.
- In Safari, open the website settings for the Fridger page and set Camera to **Allow**.
- Close other apps or tabs that may use the camera.
- Reload Fridger and tap **Start Camera** again. Camera permission must be requested by a direct button tap.
- Do not test the camera by opening `index.html` from the Files app.

### The camera opens but the barcode is not detected

- Move farther away from curved packaging.
- Rotate the package 90 degrees.
- Avoid direct reflections and improve ambient light.
- Flatten flexible packaging.
- Keep the full barcode and quiet white margins visible.
- Use manual entry when the print is damaged or too distorted.

### OCR does not find the expiration date

- Place only the date region in the guide.
- Hold still and improve lighting.
- Avoid embossed, reflective, or dot-matrix text when possible.
- Enter the date manually. OCR is an optional convenience and never blocks saving.

## Important limitations

- No browser scanner can guarantee recognition of severely bent, blurred, damaged, or reflective barcodes.
- Open Food Facts is community-maintained, so some Austrian products may be missing or incomplete.
- Product image URLs come from Open Food Facts and can stop working later.
- Browser OCR is computationally heavy and may be slow on older phones.
- Chrome on iPhone uses Apple’s WebKit camera engine, so it has many of the same platform limits as Safari.
- Initial account sign-in and cloud synchronization require internet access.
- Free service tiers and CDN availability can change. Review provider terms before turning this into a public or commercial service.

## External services and libraries

- Supabase JavaScript and Auth: https://supabase.com/docs/reference/javascript/introduction
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase Realtime: https://supabase.com/docs/guides/realtime/postgres-changes
- Open Food Facts product API: https://openfoodfacts.github.io/documentation/docs/Product-Opener/v3/products/get-api-v3-product-code/
- ZXing browser scanner: https://github.com/zxing-js/browser
- Tesseract.js: https://github.com/naptha/tesseract.js
- SheetJS browser build: https://docs.sheetjs.com/docs/getting-started/installation/standalone/
- GitHub Pages: https://docs.github.com/pages
