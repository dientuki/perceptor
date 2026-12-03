// Spec 134, REQ-2 REQ-7
export function resolveAdminUsername(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): string {
  return env.ADMIN_USER || 'admin';
}
