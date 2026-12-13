/**
 * Client-side KYC camera capture, file validation, and image compression utilities.
 * Keeps captured selfies and masked ID proofs compact (~80-200 KB) so they work
 * reliably over low-bandwidth rural connections and fit safely inside offline queues.
 */

export const ALLOWED_KYC_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_ID_PROOF_TYPES = [...ALLOWED_KYC_IMAGE_TYPES, 'application/pdf'] as const;
export const MAX_RAW_KYC_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB raw before client compression
export const MAX_RAW_KYC_PDF_BYTES = 500 * 1024; // 500 KB max raw PDF (fits 750K base64 payload limit)
export const MAX_COMPRESSED_DATA_URL_CHARS = 750_000; // ~550 KB binary max payload per doc

export interface KycFileValidationResult {
  valid: boolean;
  error?: string;
  isPdf?: boolean;
}

/**
 * Validates file MIME type (or extension fallback when OS omits MIME) and byte size.
 */
export function validateKycFileMeta(
  file: { name: string; type: string; size: number },
  allowPdf: boolean
): KycFileValidationResult {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isImage =
    (ALLOWED_KYC_IMAGE_TYPES as readonly string[]).includes(mime) ||
    (!mime && ['jpg', 'jpeg', 'png', 'webp'].includes(ext));
  const isPdf = mime === 'application/pdf' || (!mime && ext === 'pdf');

  if (!isImage && !(allowPdf && isPdf)) {
    return {
      valid: false,
      error: allowPdf
        ? 'Unsupported file format. Please upload a JPG, PNG, WEBP image or PDF document.'
        : 'Unsupported selfie format. Please capture or upload a JPG, PNG, or WEBP image.'
    };
  }

  if (file.size <= 0) {
    return { valid: false, error: 'Selected file is empty. Please capture or choose a valid file.' };
  }

  const maxBytes = isPdf ? MAX_RAW_KYC_PDF_BYTES : MAX_RAW_KYC_IMAGE_BYTES;
  if (file.size > maxBytes) {
    const limitLabel = maxBytes >= 1024 * 1024
      ? `${Math.round(maxBytes / (1024 * 1024))}MB`
      : `${Math.round(maxBytes / 1024)}KB`;
    return {
      valid: false,
      error: `File size exceeds ${limitLabel} limit. Please capture a clearer/smaller ${isPdf ? 'PDF' : 'photo'}.`
    };
  }

  return { valid: true, isPdf };
}

/**
 * Validates a Data URL produced by camera capture or file upload.
 */
export function isValidKycDataUrl(dataUrl: string, allowPdf: boolean): boolean {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  if (dataUrl.length > MAX_COMPRESSED_DATA_URL_CHARS) return false;
  const imagePrefix = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
  const pdfPrefix = /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/i;
  return imagePrefix.test(dataUrl) || (allowPdf && pdfPrefix.test(dataUrl));
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read file contents.'));
      }
    };
    reader.onerror = () => {
      reject(new Error(reader.error?.message || 'Unable to read selected file from device.'));
    };
    reader.readAsDataURL(file);
  });
}

function drawResizedToJpegDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  quality: number
): string {
  if (!srcWidth || !srcHeight) {
    throw new Error('Camera or image frame has zero dimensions.');
  }
  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context unavailable for image processing.');
  }
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses an uploaded image file on canvas so it stays lightweight for rural sync.
 */
export async function processKycFile(
  file: File,
  allowPdf: boolean,
  maxDimension = 1280,
  quality = 0.78
): Promise<{ dataUrl: string; isPdf: boolean; fileName: string; approxKb: number }> {
  const check = validateKycFileMeta(file, allowPdf);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid KYC file.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  if (check.isPdf) {
    if (rawDataUrl.length > MAX_COMPRESSED_DATA_URL_CHARS) {
      throw new Error('Encoded PDF exceeds 550KB payload limit. Please upload a smaller PDF or photo.');
    }
    return {
      dataUrl: rawDataUrl,
      isPdf: true,
      fileName: file.name,
      approxKb: Math.max(1, Math.round((rawDataUrl.length * 3) / 4 / 1024))
    };
  }

  const compressedDataUrl = await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        resolve(drawResizedToJpegDataUrl(img, img.naturalWidth, img.naturalHeight, maxDimension, quality));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Selected file could not be decoded as an image.'));
    img.src = rawDataUrl;
  });

  if (compressedDataUrl.length > MAX_COMPRESSED_DATA_URL_CHARS) {
    throw new Error('Compressed image still exceeds size limit. Please capture a lower-resolution photo.');
  }

  return {
    dataUrl: compressedDataUrl,
    isPdf: false,
    fileName: file.name,
    approxKb: Math.max(1, Math.round((compressedDataUrl.length * 3) / 4 / 1024))
  };
}

/**
 * Captures a still JPEG frame from a live HTMLVideoElement stream.
 */
export function captureVideoFrameToDataUrl(
  video: HTMLVideoElement,
  maxDimension = 1080,
  quality = 0.8
): { dataUrl: string; approxKb: number } {
  const dataUrl = drawResizedToJpegDataUrl(
    video,
    video.videoWidth,
    video.videoHeight,
    maxDimension,
    quality
  );
  if (dataUrl.length > MAX_COMPRESSED_DATA_URL_CHARS) {
    throw new Error('Captured selfie exceeds size limit. Please try again.');
  }
  return {
    dataUrl,
    approxKb: Math.max(1, Math.round((dataUrl.length * 3) / 4 / 1024))
  };
}
