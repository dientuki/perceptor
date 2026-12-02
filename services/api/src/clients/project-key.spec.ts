import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fanartApiKey } from './fanart/key';
import { projectKey } from './project-key';

// This suite exists because every project key Perceptor ships (OpenSubtitles,
// fanart.tv) has two sources, and a wrong order or a missing fall-through
// fails with no error anywhere: an empty compose default shadowing the key
// file baked into the published image leaves the feature silently off, and a
// cache shared across paths would hand one service's key to another. Real
// files, no mocks.
describe('projectKey', () => {
  const ENV = 'PERCEPTOR_TEST_PROJECT_KEY';
  let dir: string;
  let counter = 0;

  const fileWith = (content: string): string => {
    const path = join(dir, `key-${counter++}`);
    writeFileSync(path, content);
    return path;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'project-key-'));
    delete process.env[ENV];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env[ENV];
  });

  it('prefers the environment variable over the file', () => {
    process.env[ENV] = 'fake-env-key';
    expect(projectKey(ENV, fileWith('fake-file-key'))).toBe('fake-env-key');
  });

  it.each(['', '   ', '\n'])('falls through to the file when the variable is %j', (value) => {
    process.env[ENV] = value;
    expect(projectKey(ENV, fileWith('fake-file-key\n'))).toBe('fake-file-key');
  });

  it('returns null for a missing file', () => {
    expect(projectKey(ENV, join(dir, 'missing'))).toBeNull();
  });

  it('returns null for an empty file', () => {
    expect(projectKey(ENV, fileWith(' \n'))).toBeNull();
  });

  it('caches each path on its own', () => {
    const first = fileWith('first-key');
    const second = fileWith('second-key');
    expect(projectKey(ENV, first)).toBe('first-key');
    expect(projectKey(ENV, second)).toBe('second-key');
    writeFileSync(first, 'changed');
    expect(projectKey(ENV, first)).toBe('first-key');
  });
});

describe('fanartApiKey', () => {
  const saved = process.env.FANART_API_KEY;
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fanart-key-'));
    delete process.env.FANART_API_KEY;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.FANART_API_KEY;
    else process.env.FANART_API_KEY = saved;
  });

  it('reads FANART_API_KEY before its own key file', () => {
    const path = join(dir, 'fanart_api_key');
    writeFileSync(path, 'fake-file-key\n');
    expect(fanartApiKey(path)).toBe('fake-file-key');
    process.env.FANART_API_KEY = 'fake-env-key';
    expect(fanartApiKey(path)).toBe('fake-env-key');
  });
});
