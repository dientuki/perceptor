import { stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { FACTS_PREFIX } from './ytdlp-args';

export type FormatFacts = {
  filePath: string;
  fileName: string;
  container: string;
  codec: string;
  bitrateKbps: number | null;
  durationMs: number;
};

function present(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' || trimmed === 'NA' || trimmed === 'none' ? null : trimmed;
}

// Spec 126, REQ-5
export function parseFormatFacts(line: string | null): FormatFacts | null {
  if (line === null || !line.startsWith(FACTS_PREFIX)) return null;
  const fields = line.slice(FACTS_PREFIX.length).replace(/\r?\n$/, '').split('|');
  if (fields.length < 5) return null;
  const [rawExt, rawCodec, rawAbr, rawDuration] = fields.slice(-4);
  const filePath = fields.slice(0, -4).join('|');
  const container = present(rawExt);
  const codec = present(rawCodec);
  const duration = present(rawDuration);
  if (!filePath || container === null || codec === null || duration === null) return null;

  const seconds = Number(duration);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const abr = present(rawAbr);
  const kbps = abr === null ? NaN : Number(abr);
  const fileName = basename(filePath);
  if (!fileName.endsWith(`.${container}`)) return null;

  return {
    filePath,
    fileName,
    container,
    codec,
    bitrateKbps: Number.isFinite(kbps) && kbps > 0 ? Math.round(kbps) : null,
    durationMs: Math.round(seconds * 1000),
  };
}

export async function isDownloadedFileInPlace(facts: FormatFacts, outputDir: string): Promise<boolean> {
  if (resolve(dirname(facts.filePath)) !== resolve(outputDir)) return false;
  try {
    const info = await stat(facts.filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}
