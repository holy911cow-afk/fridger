import { CONFIG } from './config.js';
import { normalizeBarcode } from './utils.js';

const DESIRED_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

export class BarcodeScanner {
  constructor() {
    this.active = false;
    this.controls = null;
    this.animationFrame = null;
    this.lastDetectionAt = 0;
    this.lastBarcode = '';
  }

  async start({ video, stream, onResult, onMode }) {
    await this.stop();
    this.active = true;

    if ('BarcodeDetector' in globalThis) {
      try {
        const supported = typeof BarcodeDetector.getSupportedFormats === 'function'
          ? await BarcodeDetector.getSupportedFormats()
          : DESIRED_FORMATS;
        const formats = DESIRED_FORMATS.filter((format) => supported.includes(format));
        if (formats.length) {
          onMode?.('Using the browser barcode detector.');
          const detector = new BarcodeDetector({ formats });
          this.startNativeLoop(video, detector, onResult);
          return;
        }
      } catch (error) {
        console.warn('Native BarcodeDetector could not start; using ZXing fallback.', error);
      }
    }

    onMode?.('Using the ZXing barcode scanner fallback.');
    const { BrowserMultiFormatReader } = await import(CONFIG.ZXING_JS_URL);
    if (!this.active) return;
    const reader = new BrowserMultiFormatReader();
    this.controls = await reader.decodeFromStream(stream, video, (result) => {
      if (!this.active || !result) return;
      const code = normalizeBarcode(result.getText?.() ?? result.text ?? '');
      if (code) this.emitResult(code, onResult);
    });
  }

  startNativeLoop(video, detector, onResult) {
    let lastAttempt = 0;
    const loop = async (timestamp) => {
      if (!this.active) return;
      if (timestamp - lastAttempt > 220 && video.readyState >= 2) {
        lastAttempt = timestamp;
        try {
          const results = await detector.detect(video);
          const code = normalizeBarcode(results?.[0]?.rawValue || '');
          if (code) this.emitResult(code, onResult);
        } catch (error) {
          if (this.active && error?.name !== 'InvalidStateError') console.debug('Barcode frame was not decoded.', error);
        }
      }
      this.animationFrame = requestAnimationFrame(loop);
    };
    this.animationFrame = requestAnimationFrame(loop);
  }

  emitResult(code, onResult) {
    if (![8, 12, 13].includes(code.length)) return;
    const now = Date.now();
    if (code === this.lastBarcode && now - this.lastDetectionAt < 2500) return;
    this.lastBarcode = code;
    this.lastDetectionAt = now;
    onResult?.(code);
  }

  async stop() {
    this.active = false;
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = null;
    if (this.controls?.stop) {
      try { this.controls.stop(); } catch (error) { console.debug('ZXing controls were already stopped.', error); }
    }
    this.controls = null;
  }
}
