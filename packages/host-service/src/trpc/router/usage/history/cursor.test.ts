import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cursorAuthJsonPaths, indexAcpSessions } from "./cursor";
import { cursorEventsToEntries } from "./cursor-events";

describe("cursorAuthJsonPaths", () => {
	test("reads APPDATA/Cursor/auth.json first on Windows", () => {
		const home = join("C:", "Users", "me");
		const appData = join(home, "AppData", "Roaming");
		const windowsFile = join(appData, "Cursor", "auth.json");
		expect(
			cursorAuthJsonPaths({
				platform: "win32",
				env: { APPDATA: appData },
				home,
			})[0],
		).toBe(windowsFile);
		expect(
			cursorAuthJsonPaths({ platform: "linux", env: {}, home }),
		).not.toContain(windowsFile);
	});
});

describe("cursorEventsToEntries", () => {
	test("maps events with token usage into priced entries", () => {
		const entries = cursorEventsToEntries(
			[
				{
					timestamp: "1787004840166",
					model: "composer-2.5",
					conversationId: "conv-1",
					tokenUsage: {
						inputTokens: 80,
						outputTokens: 190,
						cacheReadTokens: 20_160,
						totalCents: 0.4547,
					},
				},
				// Non-token events (no tokenUsage) are skipped.
				{ timestamp: "1787004840166", model: "composer-2.5" },
			],
			0,
		);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			agent: "cursor",
			model: "composer-2.5",
			sessionId: "conv-1",
			timestampMs: 1_787_004_840_166,
			uncachedInput: 80,
			cachedInput: 20_160,
			output: 190,
			costUsd: 0.4547 / 100,
		});
	});

	test("drops events before the cutoff and events without timestamps", () => {
		const entries = cursorEventsToEntries(
			[
				{
					timestamp: "1000",
					model: "composer-2.5",
					conversationId: "conv-1",
					tokenUsage: { inputTokens: 1, outputTokens: 1 },
				},
				{
					model: "composer-2.5",
					conversationId: "conv-2",
					tokenUsage: { inputTokens: 1, outputTokens: 1 },
				},
			],
			2000,
		);
		expect(entries).toHaveLength(0);
	});
});

describe("indexAcpSessions", () => {
	test("reads each chat session's folder and title from meta.json", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cursor-acp-"));
		try {
			mkdirSync(join(dir, "s1"));
			writeFileSync(
				join(dir, "s1", "meta.json"),
				JSON.stringify({ schemaVersion: 1, cwd: "/work/app", title: "Fix" }),
			);
			mkdirSync(join(dir, "broken"));
			writeFileSync(join(dir, "broken", "meta.json"), "{");
			const sessions = await indexAcpSessions(dir);
			expect(sessions.get("s1")).toEqual({ cwd: "/work/app", title: "Fix" });
			expect(sessions.has("broken")).toBe(false);
			expect((await indexAcpSessions(join(dir, "missing"))).size).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
