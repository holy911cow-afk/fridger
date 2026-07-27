import { withTimeout } from './utils.js';

export class CameraError extends Error {
  constructor(userMessage, originalError) {
    super(userMessage);
    this.name = 'CameraError';
    this.userMessage = userMessage;
    this.originalName = originalError?.name || 'UnknownError';
    this.originalMessage = originalError?.message || String(originalError || 'Unknown camera error');
  }

  get debugText() {
    return `${this.originalName}: ${this.originalMessage}`;
  }
}

function mapCameraError(error) {
  const name = error?.name;
  if (!globalThis.isSecureContext && location.hostname !== 'localhost') {
    return new CameraError('Camera access requires HTTPS. Open the GitHub Pages HTTPS address.', error);
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return new CameraError('Camera permission was denied. Allow camera access in the browser settings, then reload.', error);
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return new CameraError('No usable camera was found on this device.', error);
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return new CameraError('The camera could not be opened. Another app or browser tab may be using it.', error);
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return new CameraError('The requested camera mode is not supported. Try switching cameras.', error);
  }
  if (name === 'AbortError') {
    return new CameraError('Camera start was interrupted. Please try again.', error);
  }
  if (String(error?.message).toLowerCase().includes('timed out')) {
    return new CameraError('Camera initialization timed out. Reload the page and try again.', error);
  }
  return new CameraError('The camera could not be opened. Check permissions and reload the page.', error);
}

export class CameraController {
  constructor() {
    this.stream = null;
    this.video = null;
    this.devices = [];
    this.currentDeviceId = null;
    this.torchEnabled = false;
  }

  async start(video, deviceId = null) {
    await this.stop();
    if (!globalThis.isSecureContext && location.hostname !== 'localhost') {
      throw mapCameraError(new Error('Insecure context'));
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError('This browser does not support camera access.', new Error('navigator.mediaDevices.getUserMedia is unavailable'));
    }

    this.video = video;
    const constraints = {
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    };

    try {
      this.stream = await withTimeout(navigator.mediaDevices.getUserMedia(constraints), 12000, 'Camera request timed out');
      video.srcObject = this.stream;
      video.setAttribute('playsinline', '');
      video.muted = true;
      await withTimeout(new Promise((resolve, reject) => {
        if (video.readyState >= 1) {
          resolve();
          return;
        }
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(video.error || new Error('Video metadata failed to load'));
        };
        const cleanup = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onError);
        };
        video.addEventListener('loadedmetadata', onLoaded, { once: true });
        video.addEventListener('error', onError, { once: true });
      }), 8000, 'Video metadata timed out');
      await video.play();

      const track = this.stream.getVideoTracks()[0];
      this.currentDeviceId = track?.getSettings?.().deviceId || deviceId || null;
      this.devices = (await navigator.mediaDevices.enumerateDevices()).filter((item) => item.kind === 'videoinput');
      this.torchEnabled = false;
      return this.getCapabilities();
    } catch (error) {
      await this.stop();
      throw mapCameraError(error);
    }
  }

  getCapabilities() {
    const track = this.stream?.getVideoTracks?.()[0];
    const capabilities = track?.getCapabilities?.() || {};
    return {
      canSwitch: this.devices.length > 1,
      canTorch: Boolean(capabilities.torch),
      deviceCount: this.devices.length
    };
  }

  async switchCamera(video = this.video) {
    if (this.devices.length < 2) return this.getCapabilities();
    const currentIndex = this.devices.findIndex((device) => device.deviceId === this.currentDeviceId);
    const next = this.devices[(currentIndex + 1 + this.devices.length) % this.devices.length];
    return this.start(video, next.deviceId);
  }

  async toggleTorch() {
    const track = this.stream?.getVideoTracks?.()[0];
    const capabilities = track?.getCapabilities?.() || {};
    if (!track || !capabilities.torch) throw new Error('Torch is not supported by this camera.');
    this.torchEnabled = !this.torchEnabled;
    await track.applyConstraints({ advanced: [{ torch: this.torchEnabled }] });
    return this.torchEnabled;
  }

  async stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
    }
    this.stream = null;
    this.torchEnabled = false;
  }
}
