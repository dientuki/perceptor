import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { EncodeCancelledError } from '../encode/cancellation';

const STDERR_TAIL_CHARS = 2000;
const KILL_GRACE_MS = 5_000;

export const PYTHON_IMAGE_DIR = '/opt/perceptor/python';
export const PYTHON_CHECKOUT_DIR = resolve(__dirname, '../../python');

// Spec 128, T014
export function resolvePythonScript(name: string): string {
  const checkout = resolve(PYTHON_CHECKOUT_DIR, name);
  return existsSync(checkout) ? checkout : `${PYTHON_IMAGE_DIR}/${name}`;
}

export interface RunPythonInput {
  scriptPath: string;
  request: unknown;
  label: string;
  target: string;
  timeoutMs: number;
}

// Spec 128, REQ-8; Spec 153, REQ-4
export function runPythonScript(input: RunPythonInput, signal: AbortSignal): Promise<string> {
  const { scriptPath, request, label, target, timeoutMs } = input;

  return new Promise((resolvePromise, reject) => {
    if (signal.aborted) {
      reject(new EncodeCancelledError());
      return;
    }

    const child = spawn('python3', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let cancelled = false;
    let timedOut = false;
    let settled = false;
    let killTimer: NodeJS.Timeout | null = null;

    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS);
    };
    const onAbort = () => {
      cancelled = true;
      kill();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolvePromise(stdout);
    };
    signal.addEventListener('abort', onAbort);

    child.stdout.on('data', (data: Buffer) => {
      stdout += data.toString('utf8');
    });
    child.stderr.on('data', (data: Buffer) => {
      stderr = (stderr + data.toString('utf8')).slice(-STDERR_TAIL_CHARS);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(new Error(`${label}: could not start python3: ${error.message}`)));
    child.on('close', (code, closeSignal) => {
      if (cancelled) {
        finish(new EncodeCancelledError());
      } else if (timedOut) {
        finish(new Error(`${label}: timed out after ${timeoutMs} ms on ${target}: ${stderr.trim()}`));
      } else if (code !== 0) {
        finish(new Error(`${label}: exit ${code ?? closeSignal} on ${target}: ${stderr.trim()}`));
      } else {
        finish(null);
      }
    });

    child.stdin.end(JSON.stringify(request));
  });
}
