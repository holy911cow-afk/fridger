import { CONFIG } from './config.js';
import { loadScriptOnce, sleep } from './utils.js';
import { parseRecognizedDate } from './validation.js';

export class ExpirationScanner {
  constructor() {
    this.active = false;
    this.worker = null;
    this.canvas = document.createElement('canvas');
  }

  async start({ video, seconds = CONFIG.EXPIRATION_SCAN_SECONDS, onProgress, onStatus, onDate }) {
    await this.stop();
    this.active = true;
    onStatus?.('Loading German OCR…');
    await loadScriptOnce(CONFIG.TESSERACT_JS_URL, 'Tesseract');
    if (!this.active) return null;

    this.worker = await globalThis.Tesseract.createWorker('deu', 1, {
      langPath: CONFIG.TESSERACT_LANG_PATH,
      logger: (message) => {
        if (!this.active) return;
        if (message.status === 'recognizing text') onProgress?.(Math.round((message.progress || 0) * 100));
        onStatus?.(formatOcrStatus(message));
      }
    });

    const deadline = Date.now() + seconds * 1000;
    while (this.active && Date.now() < deadline) {
      onStatus?.('Reading German expiration text…');
      const frame = this.captureFrame(video);
      const result = await this.worker.recognize(frame);
      if (!this.active) return null;
      const detected = parseRecognizedDate(result?.data?.text || '');
      if (detected) {
        onDate?.(detected);
        await this.stop();
        return detected;
      }
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      onStatus?.(`No full date found yet. ${remaining} seconds remaining.`);
      await sleep(450);
    }
    await this.stop();
    return null;
  }

  captureFrame(video) {
    const sourceWidth = video.videoWidth || 1280;
    const sourceHeight = video.videoHeight || 720;
    const cropWidth = Math.round(sourceWidth * 0.92);
    const cropHeight = Math.round(sourceHeight * 0.55);
    const sourceX = Math.round((sourceWidth - cropWidth) / 2);
    const sourceY = Math.round((sourceHeight - cropHeight) / 2);
    const outputWidth = Math.min(1400, cropWidth);
    const outputHeight = Math.round(outputWidth * cropHeight / cropWidth);
    this.canvas.width = outputWidth;
    this.canvas.height = outputHeight;
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, sourceX, sourceY, cropWidth, cropHeight, 0, 0, outputWidth, outputHeight);

    const image = context.getImageData(0, 0, outputWidth, outputHeight);
    const pixels = image.data;
    for (let index = 0; index < pixels.length; index += 4) {
      const gray = 0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2];
      const contrasted = gray > 150 ? 255 : gray < 85 ? 0 : Math.max(0, Math.min(255, (gray - 128) * 1.55 + 128));
      pixels[index] = contrasted;
      pixels[index + 1] = contrasted;
      pixels[index + 2] = contrasted;
    }
    context.putImageData(image, 0, 0);
    return this.canvas;
  }

  async stop() {
    this.active = false;
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try { await worker.terminate(); } catch (error) { console.debug('OCR worker was already terminated.', error); }
    }
  }
}

function formatOcrStatus(message) {
  const status = String(message?.status || 'Preparing OCR').replaceAll('_', ' ');
  const pretty = status.charAt(0).toUpperCase() + status.slice(1);
  return typeof message?.progress === 'number' ? `${pretty} ${Math.round(message.progress * 100)}%` : pretty;
}
