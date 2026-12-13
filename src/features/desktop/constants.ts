export const REQUIRED_METHODS = [
	"click",
	"capture",
	"captureRegion",
	"cancel",
	"retire",
	"setRunDeadline",
	"observe",
	"listApplications",
	"openApplication",
	"menuItems",
	"menuSelect",
	"holdKeys",
	"holdMouse",
	"acquireControl",
	"releaseControl",
	"controlState",
	"bringToCurrentSpace",
	"axSelectText",
	"holdDisplayUntilReleased",
	"releaseDisplayAwake",
];

/** Getters read by the computer worker when checking whether Escape stopped a run. */
export const REQUIRED_GETTERS = ["escapeStops"];
