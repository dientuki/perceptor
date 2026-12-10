import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicDeviceRebuildService } from './music-device-rebuild.service';
import { MusicDeviceRebuildDetails } from './entities/music-device-rebuild-details.entity';
import { MusicDevice, MusicSyncServer } from './entities/music-device.entity';
import { MusicDeviceRule } from './entities/music-device-rule.entity';
import { MusicDeviceRuleKind } from './entities/music-device.enums';
import { MusicDevicesService } from './music-devices.service';

/**
 * Security guard: `@AllowService()` only widens the global guard, so without this check any
 * signed-in user could read the library's container path and close another user's rebuild.
 */
const requireService = (principal: AuthPrincipal) => {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
};

/**
 * Security guard: a device belongs to a person, so the service credential names no owner and is
 * refused here even if one of these operations is ever opened to it by mistake.
 */
const userId = (principal: AuthPrincipal): string => {
  if (principal.type !== 'user') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
  return principal.id;
};

// Spec 156, REQ-3 REQ-4 REQ-7 REQ-9 NFR-8
@Resolver()
export class MusicDevicesResolver {
  constructor(
    private readonly rebuilds: MusicDeviceRebuildService,
    private readonly devices: MusicDevicesService,
  ) {}

  @Query(() => [MusicDevice], { name: 'musicDevices' })
  musicDevices(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDevice[]> {
    return this.devices.list(userId(principal));
  }

  @Query(() => MusicSyncServer, { name: 'musicSyncServer' })
  musicSyncServer(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicSyncServer> {
    userId(principal);
    return this.devices.server();
  }

  @Mutation(() => MusicDevice, { name: 'addMusicDevice' })
  addMusicDevice(
    @Args('name', { type: () => String }) name: string,
    @Args('syncthingDeviceId', { type: () => String })
    syncthingDeviceId: string,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDevice> {
    return this.devices.add(name, syncthingDeviceId, userId(principal));
  }

  @Mutation(() => MusicDevice, { name: 'renameMusicDevice' })
  renameMusicDevice(
    @Args('id', { type: () => Int }) id: number,
    @Args('name', { type: () => String }) name: string,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDevice> {
    return this.devices.rename(id, name, userId(principal));
  }

  @Mutation(() => Boolean, { name: 'removeMusicDevice' })
  removeMusicDevice(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    return this.devices.remove(id, userId(principal));
  }

  @Mutation(() => MusicDeviceRule, {
    name: 'addMusicDeviceRule',
    description:
      'targetId is the artist, album or playlist id; null for ALL.',
  })
  addMusicDeviceRule(
    @Args('deviceId', { type: () => Int }) deviceId: number,
    @Args('kind', { type: () => MusicDeviceRuleKind })
    kind: MusicDeviceRuleKind,
    @Args('targetId', { type: () => Int, nullable: true })
    targetId: number | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDeviceRule> {
    return this.devices.addRule(
      deviceId,
      kind,
      targetId ?? null,
      userId(principal),
    );
  }

  @Mutation(() => Boolean, { name: 'removeMusicDeviceRule' })
  removeMusicDeviceRule(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    return this.devices.removeRule(id, userId(principal));
  }

  @Mutation(() => MusicDevice, {
    name: 'rebuildMusicDevice',
    description: 'REQ-7: "Sincronizar ahora".',
  })
  rebuildMusicDevice(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDevice> {
    return this.devices.rebuild(id, userId(principal));
  }

  @AllowService()
  @Query(() => MusicDeviceRebuildDetails, { name: 'musicDeviceRebuild' })
  musicDeviceRebuild(
    @Args('rebuildId', { type: () => Int }) rebuildId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicDeviceRebuildDetails> {
    requireService(principal);
    return this.rebuilds.claim(rebuildId);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicDeviceRebuildStarted' })
  musicDeviceRebuildStarted(
    @Args('rebuildId', { type: () => Int }) rebuildId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.rebuilds.started(rebuildId);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicDeviceRebuildFinished' })
  musicDeviceRebuildFinished(
    @Args('rebuildId', { type: () => Int }) rebuildId: number,
    @Args('linked', { type: () => Int }) linked: number,
    @Args('removed', { type: () => Int }) removed: number,
    @Args('errorKey', { type: () => String, nullable: true })
    errorKey: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.rebuilds.finished(rebuildId, linked, removed, errorKey ?? null);
  }
}
