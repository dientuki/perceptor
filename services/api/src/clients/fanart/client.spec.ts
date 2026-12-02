import { SettingsService } from '@/settings/settings.service';
import { FanartClient } from './client';

const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const PROJECT_KEY = 'fake-project-key-0123456789';
const CLIENT_KEY = 'fake-personal-key-9876543210';
const LOGO = 'https://assets.fanart.tv/fanart/logo.png';
const THUMB = 'https://assets.fanart.tv/fanart/thumb.jpg';

class TestClient extends FanartClient {
  constructor(
    settings: Record<string, string>,
    private readonly key: string | null = PROJECT_KEY,
  ) {
    super({ getMap: () => Promise.resolve(settings) } as unknown as SettingsService);
  }

  protected override projectKey(): string | null {
    return this.key;
  }
}

function response(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const FULL_BODY = {
  name: 'Radiohead',
  mbid_id: MBID,
  hdmusiclogo: [{ id: '1', url: LOGO, likes: '3', copyright: 'Unknown' }],
  artistthumb: [{ id: '2', url: THUMB, likes: '1' }],
};

// This suite exists because every fanart.tv answer has to land in the right
// one of three outcomes and none of them says so on its own: a rejected key or
// a timeout read as "no entry" stamps the artist as looked up and leaves it on
// the placeholder for 30 days, an unknown artist (which fanart.tv answers with
// 200 `{}` or `[]`, not 404) read as a failure retries it forever, and the
// project key travels in the query string, so a reason that echoed the URL or
// a fetch error would leak it into the logs.
// Spec 130, REQ-11 REQ-12 NFR-3 NFR-4
describe('FanartClient', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue(response(200, FULL_BODY));
    global.fetch = fetchMock;
  });

  const requested = () => new URL(String(fetchMock.mock.calls[0][0]));

  it('returns the selected logo and thumb on a 200', async () => {
    await expect(new TestClient({}).artist(MBID)).resolves.toEqual({
      kind: 'found',
      logo: LOGO,
      thumb: THUMB,
    });
    expect(requested().origin + requested().pathname).toBe(
      `https://webservice.fanart.tv/v3/music/${MBID}`,
    );
    expect(requested().searchParams.get('api_key')).toBe(PROJECT_KEY);
  });

  it.each([
    ['a 404', response(404, { status: 'error', 'error message': 'Not found' })],
    ['a 200 `{}`', response(200, {})],
    ['a 200 `[]`', response(200, [])],
    ['a 200 with only other kinds', response(200, { name: 'X', musicbanner: [{ url: LOGO, likes: '1' }] })],
  ])('reads %s as no entry', async (_label, res) => {
    fetchMock.mockResolvedValue(res);

    await expect(new TestClient({}).artist(MBID)).resolves.toEqual({ kind: 'none' });
  });

  it.each([
    [401, true],
    [403, true],
    [429, false],
    [500, false],
  ])('fails on HTTP %i, flagging a rejected key: %s', async (status, keyRejected) => {
    fetchMock.mockResolvedValue(response(status, { error: 'invalid API key' }));

    await expect(new TestClient({}).artist(MBID)).resolves.toEqual({
      kind: 'failed',
      reason: expect.stringContaining(`HTTP ${status}`),
      keyRejected,
    });
  });

  it('fails on a timeout', async () => {
    fetchMock.mockRejectedValue(
      new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
    );

    await expect(new TestClient({}).artist(MBID)).resolves.toMatchObject({
      kind: 'failed',
      keyRejected: false,
    });
  });

  it('fails on an unreadable body', async () => {
    fetchMock.mockResolvedValue(response(200, '<html>'));

    await expect(new TestClient({}).artist(MBID)).resolves.toMatchObject({ kind: 'failed' });
  });

  it('answers none without any request when there is no project key', async () => {
    await expect(new TestClient({ fanart_client_key: CLIENT_KEY }, null).artist(MBID)).resolves.toEqual({
      kind: 'none',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends client_key only when the setting is non-empty', async () => {
    await new TestClient({ fanart_client_key: '  ' }).artist(MBID);
    expect(requested().searchParams.has('client_key')).toBe(false);

    fetchMock.mockClear();
    await new TestClient({ fanart_client_key: CLIENT_KEY }).artist(MBID);
    expect(requested().searchParams.get('client_key')).toBe(CLIENT_KEY);
    expect(requested().searchParams.get('api_key')).toBe(PROJECT_KEY);
  });

  it('never puts either key in a failed reason, even when the fetch error echoes the URL', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.reject(new TypeError(`fetch failed for ${url}`)),
    );

    const outcome = await new TestClient({ fanart_client_key: CLIENT_KEY }).artist(MBID);

    expect(outcome.kind).toBe('failed');
    const reason = outcome.kind === 'failed' ? outcome.reason : '';
    expect(reason).toContain(MBID);
    expect(reason).not.toContain(PROJECT_KEY);
    expect(reason).not.toContain(CLIENT_KEY);

    fetchMock.mockResolvedValue(response(401, { error: 'invalid API key' }));
    const rejected = await new TestClient({ fanart_client_key: CLIENT_KEY }).artist(MBID);
    expect(JSON.stringify(rejected)).not.toContain(PROJECT_KEY);
    expect(JSON.stringify(rejected)).not.toContain(CLIENT_KEY);
  });
});
