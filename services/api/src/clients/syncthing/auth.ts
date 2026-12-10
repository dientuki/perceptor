// Spec 156, NFR-5
export function syncthingApiKey(): string {
  return (process.env.SYNCTHING_API_KEY ?? '').trim();
}

// https://docs.syncthing.net/dev/rest.html#api-key
export function syncthingAuthHeaders(key: string): Record<string, string> {
  return { 'X-API-Key': key };
}
