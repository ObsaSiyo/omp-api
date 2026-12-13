# File polling

Import `@oh-my-pi/pi-natives/file-poll` for `pollFile(file, onChange, intervalMs)`. It returns a disposer; call it when the watcher is no longer needed. The API is declared in `src/contracts/file-poll.d.ts`.

`src/features/file-poll/file-poll.ts` uses `fs.watchFile` stat polling, not `fs.watch`, so atomic rename-over saves, missing files, and symlink retargets continue to be observed. The watcher is unrefed and does not keep the process alive. This feature does not use a native addon or import another feature.
