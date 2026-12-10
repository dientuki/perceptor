import { torrentOrigin } from './address';

// qBittorrent listens on QBITTORRENT_WEBUI_PORT, which install.sh moves off
// 8080 when that port is taken, while the torrent_port Setting is seeded as
// 8080 and cannot be edited. Reading the Setting alone left every such install
// with ECONNREFUSED on each download action and an unset qBittorrent password.
describe('torrentOrigin', () => {
  const originalPort = process.env.QBITTORRENT_WEBUI_PORT;
  const config = { torrent_host: 'torrent', torrent_port: '8080' };

  afterEach(() => {
    if (originalPort === undefined) delete process.env.QBITTORRENT_WEBUI_PORT;
    else process.env.QBITTORRENT_WEBUI_PORT = originalPort;
  });

  it('uses the port qBittorrent was told to listen on', () => {
    process.env.QBITTORRENT_WEBUI_PORT = '8181';

    expect(torrentOrigin(config)).toBe('http://torrent:8181');
  });

  it.each([undefined, ''])(
    'falls back to the stored port when the variable is %p',
    (value) => {
      if (value === undefined) delete process.env.QBITTORRENT_WEBUI_PORT;
      else process.env.QBITTORRENT_WEBUI_PORT = value;

      expect(torrentOrigin(config)).toBe('http://torrent:8080');
    },
  );
});
