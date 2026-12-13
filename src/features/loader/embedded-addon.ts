// Always null on disk. Standalone binary builds replace this module in memory
// with the target's manifest and the zstd frame of its one addon (scripts/embed-native.ts).

import type { EmbeddedAddon } from "#contracts/loader.js";

export const embeddedAddon: EmbeddedAddon | null = null;
