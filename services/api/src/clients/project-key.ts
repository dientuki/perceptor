import { readFileSync } from 'node:fs';

const fileKeys = new Map<string, string | null>();

function readKeyFile(path: string): string | null {
  if (fileKeys.has(path)) return fileKeys.get(path) ?? null;
  let key: string | null = null;
  try {
    const trimmed = readFileSync(path, 'utf8').trim();
    key = trimmed === '' ? null : trimmed;
  } catch {
    key = null;
  }
  fileKeys.set(path, key);
  return key;
}

// Spec 107, REQ-13; Spec 130, REQ-11
export function projectKey(envName: string, filePath: string): string | null {
  const fromEnv = (process.env[envName] ?? '').trim();
  if (fromEnv !== '') return fromEnv;
  return readKeyFile(filePath);
}
