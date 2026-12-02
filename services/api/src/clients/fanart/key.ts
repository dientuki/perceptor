import { projectKey } from '@/clients/project-key';

// Spec 130, REQ-11
export const FANART_KEY_FILE = '/app/secrets/fanart_api_key';

// Spec 130, REQ-11
export function fanartApiKey(filePath: string = FANART_KEY_FILE): string | null {
  return projectKey('FANART_API_KEY', filePath);
}
