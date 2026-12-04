import { scoreCandidates } from '../src/match/score';
import { searchQuery, searchYoutubeMusic } from '../src/match/search';

function minutes(ms: number | null): string {
  if (ms === null) return '?:??';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function main() {
  const [artistName, trackTitle, albumTitle = '', duration] = process.argv.slice(2);
  if (!artistName || !trackTitle) {
    console.error('usage: search-track <artist> <title> [album] [durationMs]');
    process.exit(2);
  }
  const track = { artistName, trackTitle, albumTitle, durationMs: duration ? Number(duration) : null };
  const found = await searchYoutubeMusic(track);
  console.log(`[music] search "${searchQuery(track)}": ${found.length} candidates`);
  for (const c of found) {
    console.log(`[music] candidate ${c.kind.padEnd(6)} ${minutes(c.durationMs).padStart(5)} ${c.videoId} "${c.title}" (${c.channel ?? 'no channel'})`);
  }
  const { candidates, chosen } = scoreCandidates(track, found);
  for (const c of candidates) {
    console.log(`[music] kept ${c.passed ? 'pass' : 'fail'} ${c.score.toFixed(2)} ${c.kind.padEnd(6)} ${c.videoId} "${c.title}"`);
  }
  console.log(`[music] chosen: ${chosen ? `${chosen.kind} ${chosen.videoId} "${chosen.title}" (${chosen.channel})` : 'none (no match)'}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
