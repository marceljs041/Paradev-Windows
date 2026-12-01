import type { Instance } from "@aws-sdk/client-ec2";
import { KIND_TAG, tagValue, terminateInstance } from "../ec2";
import { stoppedAtOf } from "../provider";

/**
 * What a stopped box keeps billing is its disk. Like Vercel's snapshot
 * expiry, a workspace stopped for `workspaceMs` is gone; a build box is never
 * resumed, so it goes after `environmentMs`.
 */
export interface Retention {
	workspaceMs: number;
	environmentMs: number;
}

export const DEFAULT_RETENTION: Retention = {
	workspaceMs: 30 * 24 * 60 * 60 * 1000,
	environmentMs: 24 * 60 * 60 * 1000,
};

export function boxesToTerminate(
	instances: Pick<
		Instance,
		"InstanceId" | "State" | "StateTransitionReason" | "Tags"
	>[],
	now: number,
	retention: Retention = DEFAULT_RETENTION,
): string[] {
	return instances
		.filter((instance) => {
			if (instance.State?.Name !== "stopped" || !instance.InstanceId) {
				return false;
			}
			const stoppedAt = stoppedAtOf(instance);
			if (stoppedAt === null) return false;
			const keep =
				tagValue(instance.Tags, KIND_TAG) === "workspace"
					? retention.workspaceMs
					: retention.environmentMs;
			return now - stoppedAt > keep;
		})
		.map((instance) => instance.InstanceId as string);
}

export async function terminateExpiredBoxes(
	instances: Instance[],
	retention: Retention = DEFAULT_RETENTION,
): Promise<string[]> {
	const ids = boxesToTerminate(instances, Date.now(), retention);
	for (const id of ids) await terminateInstance(id);
	return ids;
}
