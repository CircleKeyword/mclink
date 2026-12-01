import type { PublicConfig } from '@mclink/shared';
import { SCHEMA_VERSION } from '@mclink/shared';
import { brandingFor, getConfig } from '../config.js';
import { listPublishedPacks } from './packs.js';

export function buildPublicConfig(): PublicConfig {
  const config = getConfig();
  const packs = listPublishedPacks();
  return {
    schemaVersion: SCHEMA_VERSION,
    initialized: config.initialized,
    branding: brandingFor(config),
    server: {
      publicUrl: config.site.publicUrl,
      description: config.site.description,
    },
    minecraft: {
      host: config.minecraft.host,
      port: config.minecraft.port,
      version: config.minecraft.version,
    },
    features: {
      registration: config.features.registration,
      forum: config.features.forum,
      packs: packs.length > 0,
    },
    packs,
    launcher: {
      latestVersion: config.launcher.latestVersion,
      downloads: config.launcher.downloads,
    },
  };
}
