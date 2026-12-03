const MAX_FOLDER_NAME_BYTES = 255;

// Spec 128, REQ-1
export function isFolderName(value: string): boolean {
  if (value === '' || value === '.' || value === '..') return false;
  if (/[/\\\0]/.test(value)) return false;
  if (value.trim() !== value) return false;
  return Buffer.byteLength(value, 'utf8') <= MAX_FOLDER_NAME_BYTES;
}
