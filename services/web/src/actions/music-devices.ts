"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import {
  type GraphQLErrorLike,
  toActionError,
  translateGraphQLError,
} from "@/lib/graphql-error";
import type {
  MusicDevice,
  MusicDeviceActionResult,
  MusicDeviceChoice,
  MusicDeviceRuleKind,
  MusicSyncServer,
} from "@/types/music-devices";

const MUSIC_DEVICES_QUERY = `
  query MusicDevices {
    musicDevices {
      id
      name
      syncthingDeviceId
      rules {
        id
        kind
        artist {
          id
          name
        }
        album {
          id
          title
          artist {
            id
            name
          }
        }
        playlist {
          id
          name
        }
        createdAt
      }
      fileCount
      totalBytes
      rebuildState
      lastRebuiltAt
      lastErrorKey
      syncStatus {
        reachable
        connected
        lastSeenAt
        completion
        needBytes
      }
      createdAt
    }
  }
`;

const MUSIC_DEVICE_CHOICES_QUERY = `
  query MusicDeviceChoices {
    musicDevices {
      id
      name
      rules {
        id
        kind
        artist {
          id
        }
        album {
          id
        }
        playlist {
          id
        }
      }
    }
  }
`;

const MUSIC_SYNC_SERVER_QUERY = `
  query MusicSyncServer {
    musicSyncServer {
      reachable
      deviceId
    }
  }
`;

const ADD_MUSIC_DEVICE_MUTATION = `
  mutation AddMusicDevice($name: String!, $syncthingDeviceId: String!) {
    addMusicDevice(name: $name, syncthingDeviceId: $syncthingDeviceId) {
      id
    }
  }
`;

const RENAME_MUSIC_DEVICE_MUTATION = `
  mutation RenameMusicDevice($id: Int!, $name: String!) {
    renameMusicDevice(id: $id, name: $name) {
      id
    }
  }
`;

const REMOVE_MUSIC_DEVICE_MUTATION = `
  mutation RemoveMusicDevice($id: Int!) {
    removeMusicDevice(id: $id)
  }
`;

const ADD_MUSIC_DEVICE_RULE_MUTATION = `
  mutation AddMusicDeviceRule($deviceId: Int!, $kind: MusicDeviceRuleKind!, $targetId: Int) {
    addMusicDeviceRule(deviceId: $deviceId, kind: $kind, targetId: $targetId) {
      id
    }
  }
`;

const REMOVE_MUSIC_DEVICE_RULE_MUTATION = `
  mutation RemoveMusicDeviceRule($id: Int!) {
    removeMusicDeviceRule(id: $id)
  }
`;

const REBUILD_MUSIC_DEVICE_MUTATION = `
  mutation RebuildMusicDevice($id: Int!) {
    rebuildMusicDevice(id: $id) {
      id
    }
  }
`;

const UNAVAILABLE_KEYS = [
  "error.musicSync.unavailable",
  "error.media.type_disabled",
];

async function readFailure(
  error: GraphQLErrorLike,
  fallback: string,
): Promise<null> {
  redirectToClearSession([error]);
  if (UNAVAILABLE_KEYS.includes(error.extensions?.i18n?.key ?? "")) {
    return null;
  }
  throw new Error((await translateGraphQLError(error)) || fallback);
}

async function connectionFailed(): Promise<{ error: string }> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

async function runMutation(
  query: string,
  variables: Record<string, unknown>,
): Promise<MusicDeviceActionResult> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(query, variables);
  } catch (_err) {
    return connectionFailed();
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return toActionError(errors[0]);
  }

  if (!data) return connectionFailed();

  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 156, REQ-10
export async function getMusicDevices(): Promise<MusicDevice[] | null> {
  const { data, errors } = await fetchGraphQL<{
    musicDevices: MusicDevice[];
  }>(MUSIC_DEVICES_QUERY);

  if (errors && errors.length > 0) {
    return readFailure(errors[0], "Error al obtener tus dispositivos");
  }

  return (data?.musicDevices ?? []).map((device) => ({
    ...device,
    id: String(device.id),
    rules: device.rules.map((rule) => ({ ...rule, id: String(rule.id) })),
  }));
}

// Spec 156, REQ-5
export async function getMusicDeviceChoices(): Promise<
  MusicDeviceChoice[] | null
> {
  const { data, errors } = await fetchGraphQL<{
    musicDevices: {
      id: string;
      name: string;
      rules: {
        id: string;
        kind: MusicDeviceRuleKind;
        artist: { id: string } | null;
        album: { id: string } | null;
        playlist: { id: string } | null;
      }[];
    }[];
  }>(MUSIC_DEVICE_CHOICES_QUERY);

  if (errors && errors.length > 0) {
    return readFailure(errors[0], "Error al obtener tus dispositivos");
  }

  return (data?.musicDevices ?? []).map((device) => ({
    id: String(device.id),
    name: device.name,
    rules: device.rules.map((rule) => {
      const target = rule.artist ?? rule.album ?? rule.playlist;
      return {
        id: String(rule.id),
        kind: rule.kind,
        targetId: target ? String(target.id) : null,
      };
    }),
  }));
}

// Spec 156, REQ-2
export async function getMusicSyncServer(): Promise<MusicSyncServer | null> {
  const { data, errors } = await fetchGraphQL<{
    musicSyncServer: MusicSyncServer;
  }>(MUSIC_SYNC_SERVER_QUERY);

  if (errors && errors.length > 0) {
    return readFailure(errors[0], "Error al consultar Syncthing");
  }

  return data?.musicSyncServer ?? null;
}

// Spec 156, REQ-3
export async function addMusicDeviceAction(
  name: string,
  syncthingDeviceId: string,
): Promise<MusicDeviceActionResult> {
  return runMutation(ADD_MUSIC_DEVICE_MUTATION, { name, syncthingDeviceId });
}

// Spec 156, REQ-3
export async function renameMusicDeviceAction(
  id: string,
  name: string,
): Promise<MusicDeviceActionResult> {
  return runMutation(RENAME_MUSIC_DEVICE_MUTATION, { id: Number(id), name });
}

// Spec 156, REQ-9
export async function removeMusicDeviceAction(
  id: string,
): Promise<MusicDeviceActionResult> {
  return runMutation(REMOVE_MUSIC_DEVICE_MUTATION, { id: Number(id) });
}

// Spec 156, REQ-4 REQ-5
export async function addMusicDeviceRuleAction(
  deviceId: string,
  kind: MusicDeviceRuleKind,
  targetId: string | null,
): Promise<MusicDeviceActionResult> {
  return runMutation(ADD_MUSIC_DEVICE_RULE_MUTATION, {
    deviceId: Number(deviceId),
    kind,
    targetId: targetId === null ? null : Number(targetId),
  });
}

// Spec 156, REQ-5
export async function removeMusicDeviceRuleAction(
  ruleId: string,
): Promise<MusicDeviceActionResult> {
  return runMutation(REMOVE_MUSIC_DEVICE_RULE_MUTATION, { id: Number(ruleId) });
}

// Spec 156, REQ-7
export async function rebuildMusicDeviceAction(
  id: string,
): Promise<MusicDeviceActionResult> {
  return runMutation(REBUILD_MUSIC_DEVICE_MUTATION, { id: Number(id) });
}
