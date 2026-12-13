# SQLite locks

Import `@oh-my-pi/pi-natives/sqlite-locks` for `installSqliteLockShim()` and `heldFileKind(path)`. Public types live in `src/contracts/sqlite-locks.d.ts`.

Import is lazy. `installSqliteLockShim()` returns `false` when the addon predates the shim; callers must not treat that as protected locking. `heldFileKind` returns `null` when unavailable. The feature talks only to root `src/client.ts`, not other features.

Test: `test/sqlite-ofd-locks.test.ts`.
