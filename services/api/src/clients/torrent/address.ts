export function torrentOrigin(config: Record<string, string>): string {
  const port = process.env.QBITTORRENT_WEBUI_PORT || config['torrent_port'];
  return `http://${config['torrent_host']}:${port}`;
}
