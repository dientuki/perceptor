// Mirrors the api's environmentInfo query by hand — no codegen. Every
// nullable field here is typed `| null`; see
// docs/spec/features/055-environment-panel/spec.md's GraphQL Contract Delta.

export type EnvironmentEndpoint = {
  id: string;
  port: number | null;
  url: string | null;
};

export type EnvironmentInfo = {
  useTraefik: boolean;
  useHttps: boolean;
  domain: string | null;
  endpoints: EnvironmentEndpoint[];
  expectedUploadEndpoint: string | null;
  perceptorVersion: string | null;
  // Spec 126, NFR-5
  ytDlpVersion: string | null;
};
