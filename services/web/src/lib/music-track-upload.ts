import * as tus from "tus-js-client";

const CHUNK_SIZE = 8 * 1024 * 1024;
const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000];

export interface TusErrorInfo {
  key: string | undefined;
  params: Record<string, string | number> | undefined;
  message: string;
}

interface RestErrorBody {
  message?: string;
  i18n?: { key?: string; params?: Record<string, string | number> };
}

function parseBody(raw: string | undefined): RestErrorBody | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RestErrorBody;
  } catch {
    return null;
  }
}

// Spec 170, REQ-5 REQ-14
export function readTusError(err: Error): TusErrorInfo {
  const body =
    err instanceof tus.DetailedError
      ? parseBody(err.originalResponse?.getBody())
      : null;
  return {
    key: body?.i18n?.key,
    params: body?.i18n?.params,
    message: body?.message || err.message,
  };
}

interface UploadOptions {
  file: File;
  endpoint: string;
  token: string;
  mediaSourceId: number;
  onProgress: (percent: number) => void;
  onSuccess: () => void;
  onError: (error: TusErrorInfo) => void;
}

// Spec 170, REQ-5 NFR-2
export function startMusicTrackTusUpload(options: UploadOptions): {
  abort: () => void;
} {
  const upload = new tus.Upload(options.file, {
    endpoint: options.endpoint,
    chunkSize: CHUNK_SIZE,
    retryDelays: RETRY_DELAYS,
    headers: { Authorization: `Bearer ${options.token}` },
    metadata: {
      filename: options.file.name,
      mediaSourceId: String(options.mediaSourceId),
    },
    onProgress: (sent, total) =>
      options.onProgress(total > 0 ? Math.round((sent / total) * 100) : 0),
    onSuccess: () => options.onSuccess(),
    onError: (err) => options.onError(readTusError(err)),
  });
  upload.start();
  return {
    abort: () => {
      upload.abort().catch(() => {});
    },
  };
}
