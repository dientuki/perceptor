// Defends against: YouTube Music lists a playable video with no id, api then refuses the whole disc
// playlist as unreadable; an id must be filled only when one flat entry has that exact title and is
// not already used, never guessed by position.
import { describe, expect, it } from 'vitest';
import { fillMissingIds, mergeMissingIds } from './fill-missing-ids';
import type { Pacer } from '../pacing';
import type { ReadItem } from './to-report';

function item(id: string | null, title: string): ReadItem {
  return { videoId: id, title, musicArtists: [], channels: [], durationSeconds: null };
}

const pacer = { run: <T>(fn: () => Promise<T>) => fn(), wait: async () => {}, done: () => {} } as unknown as Pacer;

describe('mergeMissingIds', () => {
  it('fills an id from the one flat entry with the same title', () => {
    const merged = mergeMissingIds(
      [item('aaaaaaaaaaa', 'One'), item(null, 'Two')],
      [{ id: 'aaaaaaaaaaa', title: 'One' }, { id: 'bbbbbbbbbbb', title: ' two ' }],
    );
    expect(merged.map((i) => i.videoId)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  });

  it('leaves the id empty when the title is ambiguous or absent', () => {
    const merged = mergeMissingIds(
      [item(null, 'Two'), item(null, 'Three')],
      [{ id: 'bbbbbbbbbbb', title: 'Two' }, { id: 'ccccccccccc', title: 'Two' }],
    );
    expect(merged.map((i) => i.videoId)).toEqual([null, null]);
  });
});

describe('fillMissingIds', () => {
  it('does not call yt-dlp when every id is present', async () => {
    const items = [item('aaaaaaaaaaa', 'One')];
    const out = await fillMissingIds('PL', items, pacer, undefined, async () => {
      throw new Error('called');
    });
    expect(out).toBe(items);
  });

  it('keeps the items when yt-dlp fails', async () => {
    const items = [item(null, 'One')];
    const out = await fillMissingIds('PL', items, pacer, undefined, async () => {
      throw new Error('boom');
    });
    expect(out).toEqual(items);
  });
});
