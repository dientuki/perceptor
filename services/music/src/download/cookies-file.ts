import { randomUUID } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const COOKIES_DIR = '/tmp/perceptor-music';

export async function clearCookiesDir(dir: string = COOKIES_DIR): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

async function writeCookiesFile(content: string, dir: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `cookies-${randomUUID()}.txt`);
  await writeFile(path, content, { mode: 0o600, flag: 'wx' });
  await chmod(path, 0o600);
  return path;
}

// Spec 126, REQ-14
export async function withCookiesFile<T>(
  content: string | null,
  fn: (cookiesPath: string | null) => Promise<T>,
  dir: string = COOKIES_DIR,
): Promise<T> {
  if (content === null || content.trim() === '') return fn(null);
  const path = await writeCookiesFile(content, dir);
  try {
    return await fn(path);
  } finally {
    await rm(path, { force: true });
  }
}
