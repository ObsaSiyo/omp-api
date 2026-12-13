/** Prefix of the stamp slot linked into every addon. */
export const VERSION_STAMP_MAGIC = "PI_NATIVES_VERSION_STAMP:";

/** Total stamp slot size in bytes: magic, version, NUL padding. */
export const VERSION_STAMP_SIZE = 64;

/** Export names of pre-stamp releases (`__piNativesV18_3_2`). */
export const LEGACY_SENTINEL_RE = /^__piNativesV([A-Za-z0-9_]+)$/;
