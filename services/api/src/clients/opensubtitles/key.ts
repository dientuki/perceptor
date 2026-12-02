import { projectKey } from '@/clients/project-key';

// Spec 107, REQ-13
export const OPENSUBTITLES_KEY_FILE = '/app/secrets/opensubtitles_api_key';

// Spec 107, REQ-13
export function openSubtitlesApiKey(
  filePath: string = OPENSUBTITLES_KEY_FILE,
): string | null {
  return projectKey('OPENSUBTITLES_API_KEY', filePath);
}
