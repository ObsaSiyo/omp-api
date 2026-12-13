# Path

Import `@oh-my-pi/pi-natives/path` for `expandWindowsLongPath(path)` and `getWindowsShortPath(path)`. Types live in `src/contracts/path.d.ts`.

On Windows, each helper resolves its native export on first use; a missing export reports actionable addon information. On other platforms, each returns the original path without loading the addon. Keep those fast paths intact.

Test: `test/client.test.ts` covers the non-Windows lazy path behavior.
