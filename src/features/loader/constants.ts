export const SUPPORTED_PLATFORMS = [
	"linux-x64",
	"linux-arm64",
	"darwin-x64",
	"darwin-arm64",
	"win32-x64",
	"win32-arm64",
];

/** Keep recently created native version caches while concurrent processes start. */
export const NATIVE_CACHE_CLEANUP_GRACE_MS = 10 * 60_000;

export const EMBEDDED_ADDON_DIR_PREFIX = "embedded-";

/** Reads that a missing-native-class stand-in may safely answer. */
export const CLASS_STUB_PLAIN_STATICS: Record<string, true> = {
	prototype: true,
	name: true,
	length: true,
	constructor: true,
	then: true,
} as const;
