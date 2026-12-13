# Desktop

Import `@oh-my-pi/pi-natives/desktop` for `createDesktopSession`, Escape-stop counters, event-tap cleanup, and `desktopWindowRoster`. Types live in `src/contracts/desktop.d.ts`; implementation and ABI adapter live together in `src/features/desktop/`.

Importing the desktop subpath does not open the addon. The first operation uses the root client's loader. `desktop-adapter.ts` rejects old desktop session ABIs at construction instead of emulating methods that would weaken input ownership or cancellation. Its actual required methods and getter live in this feature's `constants.ts`.

Tests: `test/desktop.test.ts` and `test/desktop-adapter.test.ts`.
