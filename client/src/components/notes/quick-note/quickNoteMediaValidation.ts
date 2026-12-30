export const IMAGE_FILE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,image/bmp,image/svg+xml,image/tiff,image/avif,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.bmp,.svg,.svgz,.tif,.tiff,.avif';

export const DOCUMENT_FILE_ACCEPT =
  '.svg,.svgz,.tif,.tiff,.heic,.heif,.pdf,.doc,.docx,.docm,.xls,.xlsx,.xlsm,.xlsb,.csv,.ppt,.pptx,.txt,.md,.json,.xml,.zip,.rar,.7z,.rtf,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,application/zip';

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'heic',
  'heif',
  'bmp',
  'svg',
  'svgz',
  'tif',
  'tiff',
  'avif',
]);

export function getFileExtension(filename: string): string {
  const clean = String(filename || '').trim();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return '';
  return clean.slice(dotIdx + 1).toLowerCase();
}

export function isImageFile(file: { name: string; type?: string }): boolean {
  const mime = String(file.type || '').toLowerCase().trim();
  if (mime.startsWith('image/')) return true;
  const ext = getFileExtension(file.name);
  return IMAGE_EXTENSIONS.has(ext);
}

export function partitionImageSelection<T extends { name: string; type?: string }>(
  files: ArrayLike<T>
): { validImages: T[]; rejectedNames: string[] } {
  const validImages: T[] = [];
  const rejectedNames: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    if (!f) continue;
    if (isImageFile(f)) {
      validImages.push(f);
    } else {
      rejectedNames.push(f.name || 'tệp không xác định');
    }
  }
  return { validImages, rejectedNames };
}

// Unsupported inline formats may also be attached as original, download-only files.
export function isOriginalOnlyImage(file: {name: string; type?: string}): boolean {
  return ['svg', 'svgz', 'tif', 'tiff', 'heic', 'heif'].includes(getFileExtension(file.name)) ||
    /^image\/(?:svg\+xml|tiff?|heic|heif)(?:$|;)/i.test(file.type || '');
}

export function partitionDocumentSelection<T extends { name: string; type?: string }>(
  files: ArrayLike<T>
): { validDocuments: T[]; rejectedImages: string[] } {
  const validDocuments: T[] = [];
  const rejectedImages: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    if (!f) continue;
    if (isImageFile(f) && !isOriginalOnlyImage(f)) {
      rejectedImages.push(f.name || 'hình ảnh');
    } else {
      validDocuments.push(f);
    }
  }
  return { validDocuments, rejectedImages };
}
