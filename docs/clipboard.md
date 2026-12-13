# Clipboard

Import `@oh-my-pi/pi-natives/clipboard` for `copyToClipboard(text)`, `readTextFromClipboard()`, and `readImageFromClipboard()`. Reads return promises with `null` or `undefined` when no supported content exists. Their public types live in `src/contracts/clipboard.d.ts`.

`src/features/clipboard/clipboard.ts` does not load the addon until an operation is called. It gets the loader only from root `src/client.ts`, so it never imports another feature.
