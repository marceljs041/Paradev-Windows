import { describe, expect, test } from "bun:test";
import { boxesToTerminate } from "./housekeeping";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-30T12:00:00Z");

function box(id: string, kind: string, state: string, stopped?: string) {
	return {
		InstanceId: id,
		State: { Name: state as "stopped" },
		StateTransitionReason: stopped ? `User initiated (${stopped} GMT)` : "",
		Tags: [
			{ Key: "paradev:box", Value: id },
			{ Key: "paradev:kind", Value: kind },
		],
	};
}

describe("box housekeeping", () => {
	test("terminates only boxes stopped past their retention", () => {
		expect(
			boxesToTerminate(
				[
					box("i-old-ws", "workspace", "stopped", "2026-10-01 10:00:00"),
					box("i-new-ws", "workspace", "stopped", "2026-11-20 10:00:00"),
					box("i-old-build", "environment", "stopped", "2026-11-28 10:00:00"),
					box("i-running", "workspace", "running"),
					box("i-unknown", "workspace", "stopped"),
				],
				NOW,
				{ workspaceMs: 30 * DAY, environmentMs: DAY },
			),
		).toEqual(["i-old-ws", "i-old-build"]);
	});
});
