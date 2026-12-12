// A feedback screenshot's encoding: whatever picture a person gives,
// the window's own capture, a file, a paste or a drop, is drawn again and
// saved as WebP, so the original bytes (and the metadata they may hold) never
// leave the window.  The core checks the container and strips what Chromium's
// encoder adds; it never decodes.

// Quality steps tried at one size; then the picture shrinks and they run again.
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3];
const SHRINK = 0.75;

const encode = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", quality));

/**
 * `source` as a WebP of at most `bytes`, its long side at most `side` pixels (the core says both):
 * the best quality that fits, and a smaller picture when none does.  Rejects
 * when the picture can't be read or this browser can't write WebP.
 */
export async function toWebp(source: Blob, bytes: number, side: number): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  try {
    let scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    for (;;) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const blob = await encode(canvas, quality);
        if (blob === null || blob.type !== "image/webp") throw new Error("No WebP encoder");
        if (blob.size <= bytes) return blob;
      }
      if (canvas.width === 1 && canvas.height === 1) throw new Error("Too large");
      scale *= SHRINK;
    }
  } finally {
    bitmap.close();
  }
}

/** A blob's bytes as base64, as the contract carries a screenshot. */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  // In slices, which `String.fromCharCode` takes without overflowing the stack.
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
