// Terminates boxes that have stayed stopped past their retention, every six
// hours. Run by the `box-housekeeping` compose service (profile aws).
// AWS_BOX_RETAIN_STOPPED_DAYS (default 30) is how long a stopped workspace
// keeps its disk.
import { listInstances } from "../ec2";
import { DEFAULT_RETENTION, terminateExpiredBoxes } from "./housekeeping";

const EVERY_MS = 6 * 60 * 60 * 1000;
const days = Number(process.env.AWS_BOX_RETAIN_STOPPED_DAYS || 30);
const retention = {
	...DEFAULT_RETENTION,
	workspaceMs: days * 24 * 60 * 60 * 1000,
};

async function sweep() {
	try {
		const ids = await terminateExpiredBoxes(await listInstances(), retention);
		console.log(
			`[box-housekeeping] ${ids.length ? `terminated ${ids.join(", ")}` : "nothing to terminate"}`,
		);
	} catch (error) {
		console.error("[box-housekeeping]", error);
	}
}

await sweep();
setInterval(sweep, EVERY_MS);
