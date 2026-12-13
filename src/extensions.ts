/** Runtime feature modules are lazy; the root client provides their shared contracts. */
export const extensions = {
	clipboard: () => import("#features/clipboard/clipboard.js"),
	desktop: () => import("#features/desktop/desktop.js"),
	loader: () => import("#features/loader/index.js"),
	filePoll: () => import("#features/file-poll/file-poll.js"),
	path: () => import("#features/path/path.js"),
	sqliteLocks: () => import("#features/sqlite-locks/sqlite-locks.js"),
	version: () => import("#features/version/version-sentinel.js"),
	vcs: () => import("#features/vcs/vcs.js"),
} as const;

export type ExtensionName = keyof typeof extensions;
