import { adaptDesktopSession } from "#features/desktop/desktop-adapter.js";
import { loadNative } from "#features/loader/loader-state.js";
import {
	installVersionProtocol,
	missingNativeClass,
	missingNativeExport,
	missingNativeExportMessage,
} from "#features/loader/release.js";
import * as version from "#features/version/version-sentinel.js";

installVersionProtocol(version);

export { adaptDesktopSession, loadNative, missingNativeClass, missingNativeExport, missingNativeExportMessage };

import { extensions, type ExtensionName } from "./extensions.js";

type Extension<Name extends ExtensionName> = Awaited<ReturnType<(typeof extensions)[Name]>>;

/** Resolve a feature on demand. Loading its module does not itself load the native addon. */
export const client = {
	load<Name extends ExtensionName>(name: Name): Promise<Extension<Name>> {
		return extensions[name]() as Promise<Extension<Name>>;
	},
};
