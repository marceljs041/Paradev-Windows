// Deploys the relay and realtime Workers to your own Cloudflare account, for
// the server deploy/selfhost/.env describes:
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... bun deploy/selfhost/workers.ts
//
// --dry-run writes the configs and bundles each Worker without an account.
//
// The Workers' own wrangler.jsonc files name paradev.com's domains and
// resources, so this writes a copy for your domain to deploy/selfhost/workers/
// and deploys that. It creates the KV namespace and R2 buckets when missing,
// and sets the secrets the Workers share with the API.
//
// The sandbox gate runs on the server instead (the `gate` compose service,
// for cloud workspaces on AWS). usercontent (published pages) needs a
// two-level wildcard certificate (Advanced Certificate Manager) and is not
// deployed here.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const OUT_DIR = join(import.meta.dir, "workers");

function readEnvFile(path: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
		const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
		if (match?.[1]) values[match[1]] = match[2] ?? "";
	}
	return values;
}

const dryRun = process.argv.includes("--dry-run");
const env = readEnvFile(join(import.meta.dir, ".env"));
for (const name of dryRun
	? []
	: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
	if (!process.env[name]) {
		console.error(`${name} must be set in the environment.`);
		process.exit(1);
	}
}
const domain = env.NEXT_PUBLIC_ROOT_DOMAIN;
if (!domain) {
	console.error(
		"deploy/selfhost/.env has no NEXT_PUBLIC_ROOT_DOMAIN; run init.ts first.",
	);
	process.exit(1);
}

function wrangler(app: string, args: string[]): string {
	const result = Bun.spawnSync([process.execPath, "x", "wrangler", ...args], {
		cwd: join(ROOT, "apps", app),
		env: process.env,
	});
	const stdout = result.stdout.toString();
	const output = `${stdout}${result.stderr.toString()}`;
	if (result.exitCode !== 0 && !/already exists/i.test(output)) {
		throw new Error(`wrangler ${args.join(" ")} failed:\n${output}`);
	}
	return stdout;
}

function readWranglerConfig(app: string): Record<string, unknown> {
	const text = readFileSync(join(ROOT, "apps", app, "wrangler.jsonc"), "utf8");
	const withoutComments = text
		.split(/\r?\n/)
		.filter((line) => !line.trim().startsWith("//"))
		.join("\n");
	return JSON.parse(withoutComments) as Record<string, unknown>;
}

function writeConfig(app: string, config: Record<string, unknown>): string {
	mkdirSync(OUT_DIR, { recursive: true });
	const path = join(OUT_DIR, `${app}.jsonc`);
	const main = relative(OUT_DIR, join(ROOT, "apps", app, "src", "index.ts"));
	const { $schema: _schema, env: _env, ...rest } = config;
	writeFileSync(
		path,
		`${JSON.stringify({ ...rest, main: main.replaceAll("\\", "/") }, null, "\t")}\n`,
	);
	return path;
}

function deploy(app: string, config: string, secrets: Record<string, string>) {
	console.log(`Deploying ${app}...`);
	if (dryRun) {
		wrangler(app, [
			"deploy",
			"--dry-run",
			"--outdir",
			join(OUT_DIR, app),
			"--config",
			config,
		]);
		return;
	}
	wrangler(app, ["deploy", "--config", config]);
	const secretsFile = join(OUT_DIR, `${app}.secrets.json`);
	writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
	try {
		wrangler(app, ["secret", "bulk", secretsFile, "--config", config]);
	} finally {
		rmSync(secretsFile, { force: true });
	}
}

function kvNamespaceId(title: string): string {
	if (dryRun) return "00000000000000000000000000000000";
	const find = () =>
		(
			JSON.parse(wrangler("relay", ["kv", "namespace", "list"])) as {
				id: string;
				title: string;
			}[]
		).find((namespace) => namespace.title === title)?.id;
	const existing = find();
	if (existing) return existing;
	wrangler("relay", ["kv", "namespace", "create", title]);
	const created = find();
	if (!created) throw new Error(`KV namespace ${title} was not created`);
	return created;
}

for (const bucket of [env.R2_PRIVATE_BUCKET, env.R2_PUBLIC_BUCKET]) {
	if (bucket && !dryRun) wrangler("relay", ["r2", "bucket", "create", bucket]);
}

const apiUrl = env.NEXT_PUBLIC_API_URL;

const relay = readWranglerConfig("relay");
deploy(
	"relay",
	writeConfig("relay", {
		...relay,
		name: "paradev-relay",
		workers_dev: false,
		routes: [{ pattern: `relay.${domain}`, custom_domain: true }],
		vars: { NEXT_PUBLIC_API_URL: apiUrl },
		kv_namespaces: [
			{ binding: "PLACEMENT", id: kvNamespaceId("paradev-relay-placement") },
		],
	}),
	{},
);

const realtime = readWranglerConfig("realtime");
deploy(
	"realtime",
	writeConfig("realtime", {
		...realtime,
		name: "paradev-realtime",
		workers_dev: false,
		routes: [{ pattern: `realtime.${domain}`, custom_domain: true }],
		vars: { NEXT_PUBLIC_API_URL: apiUrl, USERCONTENT_URL: env.USERCONTENT_URL },
		r2_buckets: [{ binding: "PRIVATE", bucket_name: env.R2_PRIVATE_BUCKET }],
	}),
	{
		NUDGE_SECRET: env.REALTIME_NUDGE_SECRET ?? "",
		AGENT_SESSION_SECRET: env.AGENT_SESSION_SECRET ?? "",
	},
);

console.log(
	dryRun
		? `Bundled relay and realtime for ${domain} in ${OUT_DIR}; nothing was deployed.`
		: `Deployed relay.${domain} and realtime.${domain}.`,
);
