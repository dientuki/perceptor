export const PROJECT_URL = 'https://github.com/dientuki/perceptor';

// Spec 125, REQ-3
export function perceptorVersion(): string {
  const value = process.env.PERCEPTOR_VERSION?.trim();
  return value ? value : 'dev';
}

// Spec 125, REQ-3 AC-15
export function userAgent(
  version: string,
  contact: string | undefined,
): string {
  const trimmed = contact?.trim() ?? '';
  return `Perceptor/${version} ( ${trimmed === '' ? PROJECT_URL : trimmed} )`;
}
