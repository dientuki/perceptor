import { KeyedError } from '../i18n/keyed-error';
import { ERROR_MUSIC_DOWNLOAD_GONE, ERROR_MUSIC_SYNC_DEVICE_GONE } from '../i18n/error-keys';

// Spec 156, REQ-9
const GONE_KEYS = new Set([ERROR_MUSIC_DOWNLOAD_GONE, ERROR_MUSIC_SYNC_DEVICE_GONE]);

// Spec 144, REQ-13; Spec 146, T008
export async function sendOrStop(
  log: string,
  id: number,
  send: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (err) {
    if (!(err instanceof KeyedError)) throw err;
    if (GONE_KEYS.has(err.key)) {
      console.log(`${log} ${id}: item gone, reporting nothing`);
    } else {
      console.error(`${log} ${id}: api refused the item with ${err.key}, stopping`);
    }
    return false;
  }
}
