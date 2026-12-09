import { KeyedError } from '../i18n/keyed-error';
import { ERROR_MUSIC_DOWNLOAD_GONE } from '../i18n/error-keys';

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
    if (err.key === ERROR_MUSIC_DOWNLOAD_GONE) {
      console.log(`${log} ${id}: item gone, reporting nothing`);
    } else {
      console.error(`${log} ${id}: api refused the item with ${err.key}, stopping`);
    }
    return false;
  }
}
