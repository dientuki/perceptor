import { open } from 'node:fs/promises';

export type Mp3BitrateMode = 'CBR' | 'VBR';

const WINDOW_BYTES = 64 * 1024;
const ID3_HEADER_BYTES = 10;
const FRAME_HEADER_BYTES = 4;
const MAX_TAG_SEARCH_BYTES = 64;

function ascii(buffer: Buffer, offset: number, length: number): string {
  if (offset < 0 || offset + length > buffer.length) return '';
  return buffer.toString('latin1', offset, offset + length);
}

function id3v2Length(header: Buffer): number {
  if (header.length < ID3_HEADER_BYTES || ascii(header, 0, 3) !== 'ID3') return 0;
  const sizeBytes = [header[6], header[7], header[8], header[9]];
  if (sizeBytes.some((b) => b === undefined || b >= 0x80)) return 0;
  const size = (sizeBytes[0]! << 21) | (sizeBytes[1]! << 14) | (sizeBytes[2]! << 7) | sizeBytes[3]!;
  const footer = (header[5]! & 0x10) !== 0 ? 10 : 0;
  return ID3_HEADER_BYTES + size + footer;
}

function isLayer3FrameHeader(buffer: Buffer, at: number): boolean {
  if (at + FRAME_HEADER_BYTES > buffer.length) return false;
  const b1 = buffer[at + 1]!;
  const b2 = buffer[at + 2]!;
  if (buffer[at] !== 0xff || (b1 & 0xe0) !== 0xe0) return false;
  if (((b1 >> 3) & 3) === 1) return false;
  if (((b1 >> 1) & 3) !== 1) return false;
  if ((b2 >> 4) === 0x0f || (b2 >> 4) === 0) return false;
  if (((b2 >> 2) & 3) === 3) return false;
  return true;
}

function classify(marker: string): Mp3BitrateMode | null {
  if (marker === 'Xing' || marker === 'VBRI') return 'VBR';
  if (marker === 'Info') return 'CBR';
  return null;
}

// Spec 136, REQ-2
export function mp3BitrateModeFromBytes(buffer: Buffer): Mp3BitrateMode | null {
  let frame = -1;
  for (let i = 0; i + FRAME_HEADER_BYTES <= buffer.length; i++) {
    if (isLayer3FrameHeader(buffer, i)) {
      frame = i;
      break;
    }
  }
  if (frame < 0) return null;

  const b1 = buffer[frame + 1]!;
  const b3 = buffer[frame + 3]!;
  const mpeg1 = ((b1 >> 3) & 3) === 3;
  const mono = ((b3 >> 6) & 3) === 3;
  const crc = (b1 & 1) === 0 ? 2 : 0;
  const sideInfo = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17;

  const exact = classify(ascii(buffer, frame + FRAME_HEADER_BYTES + crc + sideInfo, 4));
  if (exact) return exact;

  const vbri = classify(ascii(buffer, frame + FRAME_HEADER_BYTES + 32, 4));
  if (vbri === 'VBR') return vbri;

  const start = frame + FRAME_HEADER_BYTES;
  const end = Math.min(buffer.length, start + MAX_TAG_SEARCH_BYTES);
  for (let i = start; i + 4 <= end; i++) {
    const found = classify(ascii(buffer, i, 4));
    if (found) return found;
  }
  return null;
}

// Spec 136, REQ-2
export async function readMp3BitrateMode(path: string): Promise<Mp3BitrateMode | null> {
  try {
    const handle = await open(path, 'r');
    try {
      const head = Buffer.alloc(ID3_HEADER_BYTES);
      const { bytesRead } = await handle.read(head, 0, ID3_HEADER_BYTES, 0);
      const skip = id3v2Length(head.subarray(0, bytesRead));
      const buffer = Buffer.alloc(WINDOW_BYTES);
      const read = await handle.read(buffer, 0, WINDOW_BYTES, skip);
      return mp3BitrateModeFromBytes(buffer.subarray(0, read.bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
