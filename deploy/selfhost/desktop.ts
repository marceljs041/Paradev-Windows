// Builds the desktop installer for your self-hosted server:
//
//   bun deploy/selfhost/desktop.ts --domain example.com [--cloudflare-account-id <id>] [--no-package]
//
// The desktop app's server URLs and its Content-Security-Policy are fixed at
// build time, so the build reads deploy/selfhost/desktop.env (written here
// from the domain) in place of the repository's .env. Only public URLs go in
// it; no server secrets. Output: apps/desktop/release/.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const ROOT = join(import.meta.dir, "..", "..");
const DESKTOP = join(ROOT, "apps", "desktop");
const ENV_FILE = join(import.meta.dir, "desktop.env");

const { values: args } = parseArgs({
	options: {
		domain: { type: "string" },
		"cloudflare-account-id": { type: "string" },
		"no-package": { type: "boolean", default: false },
	},
});

const domain = args.domain?.trim().toLowerCase();
if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
	console.error("Usage: bun deploy/selfhost/desktop.ts --domain example.com");
	process.exit(1);
}

const url = (sub: string) => `https://${sub}.${domain}`;
const accountId = args["cloudflare-account-id"];
const values: Record<string, string> = {
	NODE_ENV: "production",
	NEXT_PUBLIC_ROOT_DOMAIN: domain,
	NEXT_PUBLIC_API_URL: url("api"),
	NEXT_PUBLIC_WEB_URL: url("app"),
	NEXT_PUBLIC_MARKETING_URL: url("app"),
	RELAY_URL: url("relay"),
	REALTIME_URL: url("realtime"),
	SANDBOX_GATE_ORIGIN: `https://*.sandbox.${domain}`,
	...(accountId
		? { R2_ENDPOINT: `https://${accountId}.r2.cloudflarestorage.com` }
		: {}),
	// No PostHog project: the desktop skips PostHog without a key.
	NEXT_PUBLIC_POSTHOG_KEY: "",
	NEXT_PUBLIC_POSTHOG_HOST: "https://posthog.invalid",
	SENTRY_DSN_DESKTOP: "",
	SENTRY_DSN_HOST_SERVICE: "",
};
writeFileSync(
	ENV_FILE,
	`${Object.entries(values)
		.map(([key, value]) => `${key}=${value}`)
		.join("\n")}\n`,
);
console.log(`Wrote ${ENV_FILE}`);

function run(script: string[]) {
	const result = Bun.spawnSync([process.execPath, "run", ...script], {
		cwd: DESKTOP,
		env: {
			...process.env,
			DESKTOP_ENV_FILE: ENV_FILE,
			// Native modules need the VS 2022 Build Tools on Windows.
			npm_config_msvs_version: process.env.npm_config_msvs_version ?? "2022",
		},
		stdout: "inherit",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}

run(["clean:dev"]);
run(["compile:app"]);
if (!args["no-package"]) {
	run([
		"package",
		"--",
		"--publish",
		"never",
		"--config",
		"electron-builder.ts",
	]);
	console.log(`Installer for ${domain}: ${join(DESKTOP, "release")}`);
}
