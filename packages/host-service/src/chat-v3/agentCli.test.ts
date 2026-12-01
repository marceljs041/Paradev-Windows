import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	agentCliUnsupported,
	findOnPath,
	npmShimTarget,
	versionedNodeProgram,
} from "./agentCli";

describe("agentCliUnsupported", () => {
	it("names the version to install when nothing is found", () => {
		const message = agentCliUnsupported({
			binary: "codex",
			minVersion: "0.160.0",
			found: null,
			upgrade: "npm i -g @openai/codex@latest",
		});
		expect(message).toContain("codex was not found");
		expect(message).toContain("0.160.0");
		expect(message).toContain("npm i -g @openai/codex@latest");
	});

	it("names both versions when one is too old", () => {
		const message = agentCliUnsupported({
			binary: "gemini",
			minVersion: "0.62.0",
			found: "0.2.1",
			upgrade: "npm i -g @google/gemini-cli@latest",
		});
		expect(message).toContain("0.62.0 or newer");
		expect(message).toContain("0.2.1 is installed");
	});

	it("omits an upgrade command it was not given", () => {
		expect(
			agentCliUnsupported({
				binary: "opencode",
				minVersion: "1.15.5",
				found: "1.0.0",
			}),
		).not.toContain("Upgrade with");
	});
});

describe("npmShimTarget", () => {
	it("resolves the exe an npm shim runs", () => {
		const root = mkdtempSync(join(tmpdir(), "npm-shim-"));
		try {
			const binDir = join(root, "node_modules", "pkg", "bin");
			mkdirSync(binDir, { recursive: true });
			writeFileSync(join(binDir, "claude.exe"), "", { mode: 0o755 });
			const shim = join(root, "claude.cmd");
			writeFileSync(
				shim,
				'@ECHO off\r\n"%dp0%\\node_modules\\pkg\\bin\\claude.exe"   %*\r\n',
			);
			expect(npmShimTarget(shim)).toBe(join(binDir, "claude.exe"));
			writeFileSync(shim, '"%_prog%" "%dp0%\\node_modules\\pkg\\cli.js" %*');
			expect(npmShimTarget(shim)).toBeNull();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("findOnPath", () => {
	it("reads the Windows-cased Path key", () => {
		const root = mkdtempSync(join(tmpdir(), "find-on-path-"));
		try {
			const name = process.platform === "win32" ? "tool.exe" : "tool";
			writeFileSync(join(root, name), "", { mode: 0o755 });
			expect(findOnPath("tool", { Path: root })).toBe(join(root, name));
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("versionedNodeProgram", () => {
	it("runs the newest version's node and script, as Cursor's launcher does", () => {
		const dir = mkdtempSync(join(tmpdir(), "cursor-agent-"));
		try {
			writeFileSync(join(dir, "cursor-agent.ps1"), "");
			for (const version of ["2026.04.01-aaa", "2026.05.07-bbb"]) {
				mkdirSync(join(dir, "versions", version), { recursive: true });
				writeFileSync(join(dir, "versions", version, "node.exe"), "");
				writeFileSync(join(dir, "versions", version, "index.js"), "");
			}
			const newest = join(dir, "versions", "2026.05.07-bbb");
			expect(versionedNodeProgram(dir, "cursor-agent")).toEqual({
				file: join(newest, "node.exe"),
				args: [join(newest, "index.js")],
			});
			expect(versionedNodeProgram(dir, "agy")).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
