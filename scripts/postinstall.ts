#!/usr/bin/env bun
// electron-builder install-app-deps runs nested bun installs, which would re-run this script.
if (process.env.SUPERSET_POSTINSTALL_RUNNING) process.exit(0);
process.env.SUPERSET_POSTINSTALL_RUNNING = "1";

function run(cmd: string[]): boolean {
	const result = Bun.spawnSync(cmd, {
		stdio: ["inherit", "inherit", "inherit"],
		env: process.env,
	});
	return result.exitCode === 0;
}

function runOrExit(cmd: string[]): void {
	if (!run(cmd)) process.exit(1);
}

runOrExit(["sherif"]);

// A direct `bun run --filter=<pkg> typecheck` bypasses turbo and needs the compiled catalogs.
if (!run(["bun", "run", "--filter=@superset/i18n", "build"])) {
	console.error(
		"postinstall: lingui compile failed; run 'bun run check:i18n' for details",
	);
}

// Nested installs from electron-builder are flaky with native deps while CI installs run.
if (process.env.CI) process.exit(0);

runOrExit(["bun", "run", "--filter=@superset/desktop", "install:electron"]);

// Electron's V8 headers need a newer compiler than Debian bookworm's default.
if (!process.env.CC && Bun.which("clang++-16")) {
	process.env.CC = "clang-16";
	process.env.CXX = "clang++-16";
}

runOrExit(["bun", "run", "--filter=@superset/desktop", "install:deps"]);
