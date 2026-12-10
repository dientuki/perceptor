import { Context, Int, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type { AuthPrincipal } from '@/auth/auth.types';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicArtist } from '@/music/entities/music-artist.entity';
import { MusicLibraryService } from '@/music/music-library.service';
import { MusicPlaylist } from '@/music-playlists/entities/music-playlist.entity';
import { MusicPlaylistsService } from '@/music-playlists/music-playlists.service';
import {
  MusicDevice,
  MusicDeviceSyncStatus,
} from './entities/music-device.entity';
import { MusicDeviceRule } from './entities/music-device-rule.entity';
import { MusicDevicesService } from './music-devices.service';

interface GqlRequestContext {
  req: object;
}

const callerId = (principal: AuthPrincipal): string =>
  principal.type === 'user' ? principal.id : '';

// Spec 156, REQ-5 REQ-10
@Resolver(() => MusicDevice)
export class MusicDeviceFieldsResolver {
  constructor(private readonly devices: MusicDevicesService) {}

  @ResolveField(() => [MusicDeviceRule])
  rules(@Parent() device: MusicDevice) {
    return this.devices.rulesOf(device.id);
  }

  @ResolveField(() => MusicDeviceSyncStatus)
  syncStatus(
    @Parent() device: MusicDevice,
    @Context() context: GqlRequestContext,
  ) {
    return this.devices.syncStatus(device, context.req);
  }
}

// Spec 156, REQ-4
@Resolver(() => MusicDeviceRule)
export class MusicDeviceRuleResolver {
  constructor(
    private readonly library: MusicLibraryService,
    private readonly playlists: MusicPlaylistsService,
  ) {}

  @ResolveField(() => MusicArtist, {
    nullable: true,
    description: 'Filled for ARTIST.',
  })
  artist(@Parent() rule: MusicDeviceRule) {
    return rule.artistId === null ? null : this.library.artistOf(rule.artistId);
  }

  @ResolveField(() => MusicAlbum, {
    nullable: true,
    description: 'Filled for ALBUM.',
  })
  album(
    @Parent() rule: MusicDeviceRule,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return rule.albumId === null
      ? null
      : this.library.findAlbum(rule.albumId, callerId(principal));
  }

  @ResolveField(() => MusicPlaylist, {
    nullable: true,
    description: 'Filled for PLAYLIST.',
  })
  async playlist(
    @Parent() rule: MusicDeviceRule,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    if (rule.playlistId === null) return null;
    const owned = await this.playlists.list(callerId(principal));
    return owned.find((playlist) => playlist.id === rule.playlistId) ?? null;
  }
}

// Spec 156, REQ-5
@Resolver(() => MusicArtist)
export class MusicArtistDevicesResolver {
  constructor(private readonly devices: MusicDevicesService) {}

  @ResolveField(() => [Int], {
    description:
      "Ids of the caller's devices holding an ARTIST rule for it (REQ-5).",
  })
  deviceIds(
    @Parent() artist: MusicArtist,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: GqlRequestContext,
  ) {
    return this.devices.deviceIds(
      'ARTIST',
      artist.id,
      callerId(principal),
      context.req,
    );
  }
}

// Spec 156, REQ-5
@Resolver(() => MusicAlbum)
export class MusicAlbumDevicesResolver {
  constructor(private readonly devices: MusicDevicesService) {}

  @ResolveField(() => [Int], {
    description:
      "Ids of the caller's devices holding an ALBUM rule for it (REQ-5).",
  })
  deviceIds(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: GqlRequestContext,
  ) {
    return this.devices.deviceIds(
      'ALBUM',
      album.id,
      callerId(principal),
      context.req,
    );
  }
}

// Spec 156, REQ-5
@Resolver(() => MusicPlaylist)
export class MusicPlaylistDevicesResolver {
  constructor(private readonly devices: MusicDevicesService) {}

  @ResolveField(() => [Int], {
    description:
      "Ids of the caller's devices holding a PLAYLIST rule for it (REQ-5).",
  })
  deviceIds(
    @Parent() playlist: MusicPlaylist,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: GqlRequestContext,
  ) {
    return this.devices.deviceIds(
      'PLAYLIST',
      playlist.id,
      callerId(principal),
      context.req,
    );
  }
}
