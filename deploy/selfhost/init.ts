// Writes deploy/selfhost/.env for a self-hosted server on <domain>:
//
//   bun deploy/selfhost/init.ts --domain example.com [options]
//
// Every key from .env.local.example is kept (its fake values satisfy the env
// schemas for features you leave off), then the server's URLs, generated
// secrets, the compose services and the self-host switches are filled in.
// It refuses to overwrite an existing .env: new secrets would make data the
// old ones sealed (stored tokens, sessions) unreadable.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const ROOT = join(import.meta.dir, "..", "..");
const OUT = join(import.meta.dir, ".env");

// The QStash development server's fixed credentials.
const QSTASH_DEV = {
	QSTASH_TOKEN:
		"eyJVc2VySUQiOiJkZWZhdWx0VXNlciIsIlBhc3N3b3JkIjoiZGVmYXVsdFBhc3N3b3JkIn0=",
	QSTASH_CURRENT_SIGNING_KEY: "sig_7kYjw48mhY7kAjqNGcy6cr29RJ6r",
	QSTASH_NEXT_SIGNING_KEY: "sig_5ZB6DVzB1wjE8S6rZ7eenA8Pdnhs",
};

const { values: args } = parseArgs({
	options: {
		domain: { type: "string" },
		"tunnel-token": { type: "string" },
		"cloudflare-account-id": { type: "string" },
		"r2-access-key-id": { type: "string" },
		"r2-secret-access-key": { type: "string" },
		"resend-api-key": { type: "string" },
		"email-from-domain": { type: "string" },
		force: { type: "boolean", default: false },
	},
});

const domain = args.domain?.trim().toLowerCase();
if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
	console.error("Usage: bun deploy/selfhost/init.ts --domain example.com");
	process.exit(1);
}
if (existsSync(OUT) && !args.force) {
	console.error(
		`${OUT} exists. Keep it (its secrets seal stored data), or pass --force to replace it.`,
	);
	process.exit(1);
}

const secret = (bytes = 32) => randomBytes(bytes).toString("hex");
const url = (sub: string) => `https://${sub}.${domain}`;
const postgresPassword = secret(24);
const accountId = args["cloudflare-account-id"];

const overrides: Record<string, string> = {
	NODE_ENV: "production",
	SELF_HOSTED: "true",
	NEXT_PUBLIC_SELF_HOSTED: "true",
	BILLING_PROVIDER: "none",

	NEXT_PUBLIC_API_URL: url("api"),
	BROWSER_API_URL: "",
	NEXT_PUBLIC_WEB_URL: url("app"),
	NEXT_PUBLIC_ADMIN_URL: url("app"),
	NEXT_PUBLIC_MARKETING_URL: url("app"),
	NEXT_PUBLIC_DOCS_URL: "https://docs.paradev.com",
	NEXT_PUBLIC_ROOT_DOMAIN: domain,
	NEXT_PUBLIC_COOKIE_DOMAIN: domain,
	MOBILE_WEB_ORIGINS: url("app"),
	EXPO_PUBLIC_API_URL: url("api"),
	EXPO_PUBLIC_ROOT_DOMAIN: domain,
	RELAY_URL: url("relay"),
	RELAY_BACKUP_URL: "",
	NEXT_PUBLIC_RELAY_URL: url("relay"),
	EXPO_PUBLIC_RELAY_URL: url("relay"),
	REALTIME_URL: url("realtime"),
	NEXT_PUBLIC_REALTIME_URL: url("realtime"),
	EXPO_PUBLIC_REALTIME_URL: url("realtime"),
	USERCONTENT_URL: url("frame"),
	MEDIA_URL: url("media"),
	STATIC_URL: url("static"),
	AGENTS_URL: url("agents"),
	// One label under the domain, so the free certificate covers it. Served
	// by the `gate` service (SANDBOX_PROVIDER=aws) through the tunnel's
	// `*.<domain>` route; specific hostnames still win over the wildcard.
	SANDBOX_GATE_ORIGIN: `https://*.${domain}`,

	POSTGRES_PASSWORD: postgresPassword,
	DATABASE_URL: `postgres://postgres:${postgresPassword}@db.localtest.me:4444/main`,
	DATABASE_URL_UNPOOLED: `postgres://postgres:${postgresPassword}@postgres:5432/main`,
	KV_REST_API_URL: "http://kv:80",
	KV_REST_API_TOKEN: secret(),
	KV_URL: "redis://redis:6379",
	QSTASH_URL: "http://qstash:8080",
	...QSTASH_DEV,

	BETTER_AUTH_SECRET: secret(),
	SECRETS_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
	USERCONTENT_TOKEN_SECRET: secret(),
	AGENT_WORKER_SECRET: secret(),
	AGENT_TURN_SIGNING_SECRET: secret(),
	AGENT_SESSION_SECRET: secret(),
	SANDBOX_GATE_SECRET: secret(),
	// Cloud workspaces on EC2: deploy/selfhost/aws/setup.ts fills in the rest.
	AWS_BOX_CONTROL_SECRET: secret(),
	REALTIME_NUDGE_SECRET: secret(),
	LEADERBOARD_INTERNAL_TOKEN: secret(),
	SUPPORT_LOOKUP_TOKEN: secret(),

	// No PostHog project: the server clients send nothing, and the .invalid
	// host (reserved, never resolves) keeps browser clients from sending too.
	NEXT_PUBLIC_POSTHOG_KEY: "phc_no_posthog_project",
	NEXT_PUBLIC_POSTHOG_HOST: "https://posthog.invalid",
	EXPO_PUBLIC_POSTHOG_KEY: "",

	R2_PRIVATE_BUCKET: "paradev-private",
	R2_PUBLIC_BUCKET: "paradev-public",
	...(accountId
		? {
				CLOUDFLARE_ACCOUNT_ID: accountId,
				R2_ENDPOINT: `https://${accountId}.r2.cloudflarestorage.com`,
			}
		: {}),
	...(args["r2-access-key-id"]
		? { R2_ACCESS_KEY_ID: args["r2-access-key-id"] }
		: {}),
	...(args["r2-secret-access-key"]
		? { R2_SECRET_ACCESS_KEY: args["r2-secret-access-key"] }
		: {}),
	...(args["resend-api-key"] ? { RESEND_API_KEY: args["resend-api-key"] } : {}),
	EMAIL_SENDING_DOMAIN: args["email-from-domain"] ?? domain,
	CLOUDFLARE_TUNNEL_TOKEN: args["tunnel-token"] ?? "",
};

const template = readFileSync(join(ROOT, ".env.local.example"), "utf8");
const values = new Map<string, string>();
for (const line of template.split(/\r?\n/)) {
	const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
	if (match?.[1]) values.set(match[1], match[2] ?? "");
}
for (const [key, value] of Object.entries(overrides)) values.set(key, value);

const header = `# Self-hosted Paradev for ${domain}. Written by deploy/selfhost/init.ts.
# Keep this file private and backed up: its secrets seal stored data.
`;
writeFileSync(
	OUT,
	`${header}${[...values].map(([key, value]) => `${key}=${value}`).join("\n")}\n`,
	{ mode: 0o600 },
);
console.log(`Wrote ${OUT} for ${domain}.`);
if (!accountId || !args["r2-access-key-id"]) {
	console.log(
		"R2 is not configured yet: uploads and published pages stay off until you add --cloudflare-account-id and the R2 keys.",
	);
}
if (!args["tunnel-token"]) {
	console.log(
		"Add CLOUDFLARE_TUNNEL_TOKEN to the .env before `--profile tunnel up`.",
	);
}
