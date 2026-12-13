import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { Download } from '@/downloads/entities/download.entity';
import { MusicTorrentResult } from '@/indexer/entities/music-torrent-result.entity';
import { MusicTorrentFile } from './entities/music-torrent-file.entity';
import { MusicTorrentAlbum } from './entities/music-torrent-album.entity';
import { MusicTorrentFolderAlbumInput } from './dto/music-torrent-folder-album.input';
import { MusicTorrentFileAssignmentInput } from './dto/music-torrent-file-assignment.input';
import { MusicTorrentService } from './music-torrent.service';

function callerId(principal: AuthPrincipal): string {
  return principal.type === 'user' ? principal.id : '';
}

// Spec 131, REQ-2 REQ-4 REQ-5 REQ-6
@Resolver()
export class MusicTorrentResolver {
  constructor(private readonly torrents: MusicTorrentService) {}

  @Query(() => [MusicTorrentResult], { name: 'searchMusicTorrents' })
  searchMusicTorrents(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('query', { type: () => String, nullable: true }) query: string | null,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTorrentResult[]> {
    return this.torrents.search(albumId, query ?? null, callerId(principal));
  }

  // Spec 132, REQ-1 REQ-12
  @Query(() => [MusicTorrentResult], { name: 'searchMusicArtistTorrents' })
  searchMusicArtistTorrents(
    @Args('artistId', { type: () => Int }) artistId: number,
    @Args('query', { type: () => String, nullable: true }) query: string | null,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTorrentResult[]> {
    return this.torrents.searchArtist(
      artistId,
      query ?? null,
      callerId(principal),
    );
  }

  @Query(() => [MusicTorrentFile], { name: 'musicTorrentFiles' })
  musicTorrentFiles(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTorrentFile[]> {
    return this.torrents.files(mediaSourceId, callerId(principal));
  }

  // Spec 132, T025 REQ-5
  @Query(() => [MusicTorrentAlbum], {
    name: 'musicTorrentAlbums',
    description:
      "0.2.0, REQ-5: the albums sharing the torrent of this source, for the picker's album selector, ordered by title.",
  })
  musicTorrentAlbums(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicTorrentAlbum[]> {
    return this.torrents.torrentAlbums(mediaSourceId, callerId(principal));
  }

  @Mutation(() => Download, {
    name: 'addTorrentToMusicAlbum',
    description:
      'Since 147, an accepted call (force: true, or nothing to replace) replaces the whole album (REQ-6). Without force on an album with files or work in flight it is refused with error.music.album_replace_required.',
  })
  addTorrentToMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('infoHash', { type: () => String, nullable: true })
    infoHash: string | null,
    @Args('urls', { type: () => [String] }) urls: string[],
    @Args('releaseTitle', { type: () => String, nullable: true })
    releaseTitle: string | null,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.torrents.addTorrent(
      albumId,
      {
        infoHash: infoHash ?? null,
        urls,
        releaseTitle: releaseTitle ?? null,
        force: force ?? false,
      },
      callerId(principal),
    );
  }

  @Mutation(() => Download, {
    name: 'addMagnetToMusicAlbum',
    description:
      'Since 147, an accepted call (force: true, or nothing to replace) replaces the whole album (REQ-6). Without force on an album with files or work in flight it is refused with error.music.album_replace_required.',
  })
  addMagnetToMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('magnet', { type: () => String }) magnet: string,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.torrents.addMagnet(
      albumId,
      magnet,
      force ?? false,
      callerId(principal),
    );
  }

  // Spec 132, REQ-2 REQ-12
  @Mutation(() => [Download], {
    name: 'addTorrentToMusicAlbums',
    description:
      'REQ-2: one torrent, one source per album. Returns one Download per album, in `albumIds` order.',
  })
  addTorrentToMusicAlbums(
    @Args('albumIds', { type: () => [Int] }) albumIds: number[],
    @Args('infoHash', { type: () => String, nullable: true })
    infoHash: string | null,
    @Args('urls', { type: () => [String] }) urls: string[],
    @Args('releaseTitle', { type: () => String, nullable: true })
    releaseTitle: string | null,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    return this.torrents.addToAlbums(
      albumIds,
      {
        kind: 'TORRENT_SEARCH',
        infoHash: infoHash ?? null,
        urls,
        releaseTitle: releaseTitle ?? null,
        force: force ?? false,
      },
      callerId(principal),
    );
  }

  // Spec 132, REQ-2 REQ-12
  @Mutation(() => [Download], { name: 'addMagnetToMusicAlbums' })
  addMagnetToMusicAlbums(
    @Args('albumIds', { type: () => [Int] }) albumIds: number[],
    @Args('magnet', { type: () => String }) magnet: string,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    return this.torrents.addMagnetToAlbums(
      albumIds,
      magnet,
      force ?? false,
      callerId(principal),
    );
  }

  @Mutation(() => Download, {
    name: 'setMusicTorrentFiles',
    description:
      "`131`'s signature plus an optional `folderAlbums` (0.2.0). Omitted or empty keeps the stored\nchoices; a folder listed replaces its earlier choice. Applied before the selection is checked.",
  })
  setMusicTorrentFiles(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @Args('paths', { type: () => [String] }) paths: string[],
    // Spec 132, T025 REQ-5
    @Args('folderAlbums', {
      type: () => [MusicTorrentFolderAlbumInput],
      nullable: true,
    })
    folderAlbums: MusicTorrentFolderAlbumInput[] | null,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.torrents.setFiles(
      mediaSourceId,
      paths,
      callerId(principal),
      (folderAlbums ?? []).map((entry) => ({
        folder: entry.folder,
        albumId: entry.albumId ?? null,
      })),
    );
  }

  // Spec 165, REQ-4
  @Mutation(() => Download, {
    name: 'assignMusicTorrentFiles',
    description:
      'Owner only. Assigns unmatched files of a music torrent source to its not_in_torrent tracks, all or nothing (165).',
  })
  assignMusicTorrentFiles(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @Args('assignments', { type: () => [MusicTorrentFileAssignmentInput] })
    assignments: MusicTorrentFileAssignmentInput[],
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    return this.torrents.assignFiles(
      mediaSourceId,
      assignments,
      callerId(principal),
    );
  }
}
