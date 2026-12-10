import { Module } from '@nestjs/common';
import { SyncthingClient } from '@/clients/syncthing/client';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicModule } from '@/music/music.module';
import { MusicPlaylistsModule } from '@/music-playlists/music-playlists.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { QueueModule } from '@/queue/queue.module';
import { SettingsModule } from '@/settings/settings.module';
import {
  MusicAlbumDevicesResolver,
  MusicArtistDevicesResolver,
  MusicDeviceFieldsResolver,
  MusicDeviceRuleResolver,
  MusicPlaylistDevicesResolver,
} from './music-device-fields.resolver';
import { MusicDeviceRebuildService } from './music-device-rebuild.service';
import { MusicDevicesResolver } from './music-devices.resolver';
import { MusicDevicesService } from './music-devices.service';
import { SyncthingSyncService } from './syncthing-sync.service';

// Spec 156, T004 T006 T007
@Module({
  imports: [
    MediaCapabilitiesModule,
    MediaRootsModule,
    QueueModule,
    SettingsModule,
    MusicModule,
    MusicPlaylistsModule,
  ],
  providers: [
    SyncthingClient,
    SyncthingSyncService,
    MusicDeviceRebuildService,
    MusicDevicesService,
    MusicDevicesResolver,
    MusicDeviceFieldsResolver,
    MusicDeviceRuleResolver,
    MusicArtistDevicesResolver,
    MusicAlbumDevicesResolver,
    MusicPlaylistDevicesResolver,
  ],
  exports: [SyncthingClient, SyncthingSyncService, MusicDeviceRebuildService],
})
export class MusicDevicesModule {}
