// QR reading. Everything happens in this tab: camera frames and images are
// drawn to a canvas and decoded here, then discarded. Nothing is uploaded.
let jsQRPromise = null;

/** jsQR is only loaded the first time it is needed. */
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!jsQRPromise) {
    jsQRPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/jsQR.js";
      script.onload = () => resolve(window.jsQR);
      script.onerror = () => {
        jsQRPromise = null;
        reject(new Error("The QR reader could not be loaded."));
      };
      document.head.appendChild(script);
    });
  }
  return jsQRPromise;
}

async function nativeDetector() {
  try {
    if ("BarcodeDetector" in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes("qr_code")) return new window.BarcodeDetector({ formats: ["qr_code"] });
    }
  } catch {
    /* fall back to jsQR */
  }
  return null;
}

function decodePixels(jsQR, imageData) {
  const hit = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });
  return hit ? hit.data : null;
}

async function bitmapFromFile(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file);
    } catch {
      /* try <img> below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decodes a QR code from an image file. Returns the text, or throws. */
export async function decodeImageFile(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That image is too large. Choose one under 15 MB.");
  let source;
  try {
    source = await bitmapFromFile(file);
  } catch {
    throw new Error("That image could not be opened.");
  }
  const jsQR = await loadJsQR();
  const w0 = source.width;
  const h0 = source.height;
  // Try the full image first, then smaller copies: big photos of screens often decode better when shrunk.
  for (const maxSide of [1600, 900, 500]) {
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; // transparent PNGs: QR codes need a light background
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const text = decodePixels(jsQR, ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (text) {
      if (source.close) source.close();
      return text;
    }
  }
  const detector = await nativeDetector();
  if (detector) {
    try {
      const found = await detector.detect(source);
      if (found.length) {
        if (source.close) source.close();
        return found[0].rawValue;
      }
    } catch {
      /* no result */
    }
  }
  if (source.close) source.close();
  throw new Error("No QR code was found in that image. Try a sharper screenshot with the whole code visible.");
}

export function cameraErrorMessage(err) {
  if (!window.isSecureContext || !navigator.mediaDevices) return "The camera needs a secure (https) connection.";
  switch (err && err.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow the camera for this site in your browser settings, or upload an image instead.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera was found on this device.";
    case "NotReadableError":
      return "The camera is in use by another app. Close it and try again.";
    default:
      return "The camera could not be started.";
  }
}

/** Live camera scanner. Call start(video, onText) and stop(). */
export class CameraScanner {
  constructor() {
    this.stream = null;
    this.timer = null;
    this.running = false;
  }

  async start(video, onText) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const e = new Error("unsupported");
      e.name = "NotSupportedError";
      throw e;
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.srcObject = this.stream;
    video.setAttribute("playsinline", "");
    video.muted = true;
    await video.play();
    this.running = true;

    const detector = await nativeDetector();
    const jsQR = detector ? null : await loadJsQR();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const loop = async () => {
      if (!this.running) return;
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          let text = null;
          if (detector) {
            const found = await detector.detect(video);
            if (found.length) text = found[0].rawValue;
          } else {
            const scale = Math.min(1, 800 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            text = decodePixels(jsQR, ctx.getImageData(0, 0, canvas.width, canvas.height));
          }
          if (text && this.running) {
            const keepGoing = onText(text);
            if (keepGoing === false) return;
          }
        }
      } catch {
        /* skip this frame */
      }
      if (this.running) this.timer = setTimeout(loop, 150);
    };
    loop();
  }

  stop(video) {
    this.running = false;
    clearTimeout(this.timer);
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }
}
