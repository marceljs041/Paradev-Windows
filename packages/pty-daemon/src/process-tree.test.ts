import { describe, expect, test } from "bun:test";
import {
	collectProcessSignalTargets,
	collectProcessTree,
	hasRunningForegroundProcess,
	parseForegroundProcessState,
	parseProcessTable,
	parseWindowsProcessTable,
} from "./process-tree.ts";

describe("parseProcessTable", () => {
	test("parses pid/ppid/pgid/tty columns", () => {
		const rows = parseProcessTable(
			[
				"  100   1  100 ttys012  Ss",
				"  200 100  100 ttys012  S",
				"  300   1  300 ??       S",
			].join("\n"),
		);
		expect(rows).toEqual([
			{ pid: 100, ppid: 1, pgid: 100, tty: "ttys012" },
			{ pid: 200, ppid: 100, pgid: 100, tty: "ttys012" },
			{ pid: 300, ppid: 1, pgid: 300, tty: null },
		]);
	});

	test("normalizes no-tty markers to null", () => {
		for (const marker of ["??", "?", "-"]) {
			const rows = parseProcessTable(`  100   1  100 ${marker}  S`);
			expect(rows[0]?.tty).toBeNull();
		}
	});

	test("drops zombie rows", () => {
		const rows = parseProcessTable(
			["  100   1  100 ttys000  Ss", "  200 100  100 ttys000  Z"].join("\n"),
		);
		expect(rows.map((r) => r.pid)).toEqual([100]);
	});

	test("drops malformed rows", () => {
		const rows = parseProcessTable(
			["garbage", "  0  1  1 ?? S", "  100  1  0 ?? S", ""].join("\n"),
		);
		expect(rows).toEqual([]);
	});
});

describe("collectProcessSignalTargets — caller-ancestry protection", () => {
	const row = (
		pid: number,
		ppid: number,
		pgid: number,
		tty: string | null = null,
	) => ({ pid, ppid, pgid, tty });

	test("never signals a group the caller's ancestor chain belongs to", () => {
		// A target-tree member sharing a pgid with the caller's ancestor
		// (a process that never called setsid) must not drag the invoking
		// shell/terminal/test-runner into a killpg — this has SIGKILLed
		// developer sessions.
		const table = [
			row(process.pid, 4000, 5000),
			row(4000, 1, 4500), // caller's ancestor
			row(100, 1, 100), // kill root
			row(101, 100, 4500), // tree member colliding with ancestor's group
			row(102, 100, 102), // tree member in its own group
		];
		const targets = collectProcessSignalTargets(100, {
			table,
			signalGroups: true,
		});
		const pgids = targets.filter((t) => t.target === "pgid").map((t) => t.id);
		const pids = targets.filter((t) => t.target === "pid").map((t) => t.id);
		expect(pgids).not.toContain(4500);
		expect(pgids).not.toContain(5000);
		expect(pgids).toEqual(expect.arrayContaining([100, 102]));
		// The colliding tree member itself is still signalled by pid.
		expect(pids).toEqual(expect.arrayContaining([100, 101, 102]));
		expect(pids).not.toContain(4000);
		expect(pids).not.toContain(process.pid);
	});

	test("tty straggler matching never adds the caller's ancestors", () => {
		const table = [
			row(process.pid, 4000, 5000, "ttys009"),
			row(4000, 1, 4500, "ttys009"), // ancestor on the same tty
			row(100, 1, 100, "ttys009"), // kill root on the session tty
			row(900, 1, 900, "ttys009"), // unrelated straggler on the tty
		];
		const targets = collectProcessSignalTargets(100, {
			table,
			ttyName: "ttys009",
		});
		const pids = targets.filter((t) => t.target === "pid").map((t) => t.id);
		expect(pids).toEqual(expect.arrayContaining([100, 900]));
		expect(pids).not.toContain(4000);
		expect(pids).not.toContain(process.pid);
	});
});

describe("hasRunningForegroundProcess", () => {
	test("parseForegroundProcessState compares tpgid and pgid", () => {
		expect(parseForegroundProcessState("  100   100\n")).toBe(false);
		expect(parseForegroundProcessState("  250   100\n")).toBe(true);
		expect(parseForegroundProcessState("")).toBe(false);
		expect(parseForegroundProcessState("  -1   100\n")).toBe(false);
		expect(parseForegroundProcessState("  0   100\n")).toBe(false);
	});

	test("returns false immediately for invalid pids", async () => {
		expect(await hasRunningForegroundProcess(0)).toBe(false);
		expect(await hasRunningForegroundProcess(-5)).toBe(false);
		expect(await hasRunningForegroundProcess(Number.NaN)).toBe(false);
		expect(await hasRunningForegroundProcess(1.5)).toBe(false);
	});
});

describe("parseWindowsProcessTable", () => {
	test("maps each process to its own group with no tty", () => {
		expect(
			parseWindowsProcessTable(
				["0 0 100", "4 0 ", "4200 4100 300", "garbage"].join("\r\n"),
			),
		).toEqual([
			{ pid: 4, ppid: 0, pgid: 4, tty: null },
			{ pid: 4200, ppid: 4100, pgid: 4200, tty: null, startedAt: 300 },
		]);
	});
});

describe("collectProcessTree", () => {
	test("skips a child whose parent pid was reused by a newer process", () => {
		const tree = collectProcessTree(100, [
			{ pid: 100, ppid: 1, pgid: 100, tty: null, startedAt: 500 },
			{ pid: 200, ppid: 100, pgid: 200, tty: null, startedAt: 600 },
			{ pid: 300, ppid: 100, pgid: 300, tty: null, startedAt: 400 },
		]);
		expect([...tree].sort()).toEqual([100, 200]);
	});
});
