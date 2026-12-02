import { initBootErrorHandling, reportBootError } from "./lib/boot-errors";

// Static imports run before the importing module's body, so the app loads
// through a dynamic import to keep a module-load crash off a blank window.
initBootErrorHandling(document.querySelector("app"));

import("./index").catch((error: unknown) => {
	reportBootError("The app interface failed to load", error);
});
