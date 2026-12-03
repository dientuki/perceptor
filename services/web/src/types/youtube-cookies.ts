// Spec 126, REQ-14
export interface YoutubeCookiesStatus {
  configured: boolean;
  uploadedAt: string | null;
}

export type YoutubeCookiesActionResult =
  | { status: YoutubeCookiesStatus }
  | { error: string; errorKey?: string };
