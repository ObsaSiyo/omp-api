# Version

`src/features/version/` owns release-identity checks. `constants.ts` defines the linked 64-byte stamp slot; `version-sentinel.ts` verifies an exact version and recognizes legacy `__piNativesV*` exports. The independent loader receives the three checks in `src/contracts/version.d.ts` through root `src/client.ts`, not through a feature-to-feature import.

A build's stamp is embedded by `omp-engine` and verified against the npm package version before using its addon. Script tooling in `scripts/embed-native.ts` and `scripts/stamp-native-version.ts` uses these same checks. Keep byte checks exact; accepting a prefix such as `18.1.1` as `18.1.10` is a release mismatch.

Tests: `test/embed-native.test.ts` and `test/legacy-desktop-sentinel.test.ts`.
