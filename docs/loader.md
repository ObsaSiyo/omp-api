# Loader

`src/features/loader/` owns the native addon entrypoint. The package root imports `dist/features/loader/index.js`, whose generated export block mirrors the napi-rs ABI in `src/contracts/native.d.ts`. The root `src/client.ts` injects the version checks; no loader module imports another feature.

- `context.ts`: platform detection, optional platform-leaf discovery, and ordered candidate paths.
- `cache.ts`: versioned cache maintenance. Fresh or in-use directories must never be removed.
- `embedded.ts`: embedded-addon extraction to a build-hash path and Windows staging. Preserve atomic writes and probe order.
- `release.ts`: version validation and actionable diagnostics for resident or missing exports.
- `loader-state.ts`: open a candidate once, initialize the async runtime after `dlopen`, and return bindings.

The optional platform leaf and `package.json` version must match. A stale file prompts reinstall; a current file paired with an old addon already resident in the process requires restart. For a local Rust build, run `bun run gen:bindings --engine /path/to/omp-engine`, then `bun run build --source <addon.node> --bindings <index.d.ts>`.

Applications compiling a standalone Bun executable import `embeddedAddonFiles` from `@oh-my-pi/pi-natives/embed-native`. The build-time helper validates the addon version before embedding it into Bun's `files` map. It uses an explicit `nativeDir`, local `artifacts/`, or the matching installed platform leaf in that order. The package's `prepare` step builds runtime JS for Git installs; `prepack` does the same for npm archives.

Tests: `test/loader-candidates.test.ts`, `test/windows-staging.test.ts`, `test/addon-path-characters.test.ts`, and `test/stale-addon-export.test.ts`.
