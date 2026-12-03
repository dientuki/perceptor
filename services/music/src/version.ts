import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { YTDLP_PATH } from './download/run-ytdlp';

const run = promisify(execFile);

// Spec 126, NFR-5
export async function readYtDlpVersion(command: string = YTDLP_PATH): Promise<string> {
  const { stdout } = await run(command, ['--version'], { timeout: 30_000 });
  const version = stdout.trim();
  if (!version) throw new Error(`${command} --version printed nothing`);
  return version;
}
