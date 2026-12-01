#!/usr/bin/env bun
// Fails on any biome diagnostic, including infos and warnings.
const result = Bun.spawnSync(
	["bunx", "@biomejs/biome@2.4.2", "check", ...process.argv.slice(2)],
	{ stdout: "pipe", stderr: "pipe" },
);

const output = `${result.stdout.toString()}${result.stderr.toString()}`;
process.stdout.write(output);

if (/Found \d+ (error|info|warning)/.test(output)) process.exit(1);
process.exit(result.exitCode ?? 1);
