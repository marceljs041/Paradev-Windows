/** Antigravity CLI quota from the same read-only Google login used by `agy`. */
import { execFile } from "node:child_process";
import { platform } from "node:os";
import { promisify } from "node:util";
import type { UsageAccount, UsageQuotaWindow } from "./types";
import { readWindowsCredential } from "./windows-credential";

const execFileAsync = promisify(execFile);
const BASE_URLS = [
	"https://daily-cloudcode-pa.googleapis.com",
	"https://cloudcode-pa.googleapis.com",
];
const FETCH_TIMEOUT_MS = 10_000;

const BUCKETS: Record<string, string> = {
	"gemini-5h": "Session — Gemini Models",
	"gemini-weekly": "Weekly — Gemini Models",
	"3p-5h": "Session — Claude and GPT Models",
	"3p-weekly": "Weekly — Claude and GPT Models",
};

interface AgyAuth {
	token?: {
		access_token?: string;
		refresh_token?: string;
		expiry?: string | number;
	};
	email?: string;
	id_token_email?: string;
	tier_display_name?: string;
}

function expiryMs(value: string | number | undefined): number {
	if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
	if (typeof value === "string") {
		const numeric = Number(value);
		if (Number.isFinite(numeric))
			return numeric < 1e12 ? numeric * 1000 : numeric;
		return Date.parse(value);
	}
	return Number.POSITIVE_INFINITY;
}

// go-keyring names the macOS item service "gemini", account "antigravity",
// and the Windows credential "gemini:antigravity".
const KEYRING_SERVICE = "gemini";
const KEYRING_ACCOUNT = "antigravity";

export function parseAgyKeyringValue(value: string): AgyAuth | null {
	const stored = value.trim();
	const text = stored.startsWith("go-keyring-base64:")
		? Buffer.from(stored.slice("go-keyring-base64:".length), "base64").toString(
				"utf8",
			)
		: stored;
	try {
		return JSON.parse(text) as AgyAuth;
	} catch {
		return null;
	}
}

async function readAgyKeyringValue(): Promise<string | null> {
	if (platform() === "win32")
		return readWindowsCredential(`${KEYRING_SERVICE}:${KEYRING_ACCOUNT}`);
	if (platform() !== "darwin") return null;
	try {
		const { stdout } = await execFileAsync(
			"security",
			[
				"find-generic-password",
				"-s",
				KEYRING_SERVICE,
				"-a",
				KEYRING_ACCOUNT,
				"-w",
			],
			{ timeout: 5_000 },
		);
		return stdout;
	} catch {
		return null;
	}
}

async function readAgyAuth(): Promise<AgyAuth | null> {
	const value = await readAgyKeyringValue();
	return value ? parseAgyKeyringValue(value) : null;
}

export function mapAgyQuotaWindows(value: unknown): UsageQuotaWindow[] {
	const groups =
		typeof value === "object" && value !== null && "groups" in value
			? (value as { groups?: unknown }).groups
			: null;
	if (!Array.isArray(groups)) return [];
	const found = new Map<string, UsageQuotaWindow>();
	for (const group of groups) {
		if (!group || typeof group !== "object" || !("buckets" in group)) continue;
		const buckets = (group as { buckets?: unknown }).buckets;
		if (!Array.isArray(buckets)) continue;
		for (const bucket of buckets) {
			if (!bucket || typeof bucket !== "object") continue;
			const item = bucket as {
				bucketId?: unknown;
				remainingFraction?: unknown;
				resetTime?: unknown;
			};
			if (
				typeof item.bucketId !== "string" ||
				!BUCKETS[item.bucketId] ||
				typeof item.remainingFraction !== "number"
			)
				continue;
			const reset =
				typeof item.resetTime === "string" ? new Date(item.resetTime) : null;
			found.set(item.bucketId, {
				id: item.bucketId,
				label: BUCKETS[item.bucketId] as string,
				usedPercent: Math.round(
					(1 - Math.max(0, Math.min(1, item.remainingFraction))) * 100,
				),
				resetsAt: reset && !Number.isNaN(reset.getTime()) ? reset : null,
			});
		}
	}
	return Object.keys(BUCKETS).flatMap((id) => {
		const window = found.get(id);
		return window ? [window] : [];
	});
}

export async function fetchAgyAccounts(): Promise<UsageAccount[]> {
	const auth = await readAgyAuth();
	const accessToken = auth?.token?.access_token;
	if (!accessToken) return [];
	const base = {
		agent: "agy" as const,
		credentialKind: "subscription" as const,
		accountKey: "keychain:gemini:antigravity",
		sourceLabel: platform() === "win32" ? "Credential Manager" : "Keychain",
		email: auth?.email ?? auth?.id_token_email ?? null,
		plan: auth?.tier_display_name || null,
		creditsBalance: null,
		extraUsage: null,
		selection: null,
		isDefault: false,
		fetchedAt: new Date(),
	};
	const expiry = expiryMs(auth?.token?.expiry);
	if (Number.isFinite(expiry) && expiry <= Date.now()) {
		const renewable = Boolean(auth?.token?.refresh_token);
		return [
			{
				...base,
				status: renewable ? "token_stale" : "token_expired",
				statusDetail: "Antigravity sign-in expired — run `agy` to refresh it.",
				windows: [],
			},
		];
	}
	try {
		let lastStatus = 0;
		for (const baseUrl of BASE_URLS) {
			const response = await fetch(
				`${baseUrl}/v1internal:retrieveUserQuotaSummary`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${accessToken}`,
						"Content-Type": "application/json",
						"User-Agent": "antigravity",
					},
					body: "{}",
					signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
				},
			);
			lastStatus = response.status;
			if (response.status === 401) {
				return [
					{
						...base,
						status: "token_expired",
						statusDetail:
							"Antigravity sign-in expired — run `agy` to refresh it.",
						windows: [],
					},
				];
			}
			if (!response.ok) continue;
			const windows = mapAgyQuotaWindows(await response.json());
			if (windows.length > 0)
				return [{ ...base, status: "ok", statusDetail: null, windows }];
		}
		if (lastStatus === 403) {
			return [
				{
					...base,
					status: "unavailable",
					statusDetail:
						"Google does not report quota for this plan. Token usage is in the history below.",
					windows: [],
				},
			];
		}
		throw new Error(`Usage endpoint returned ${lastStatus || "no data"}.`);
	} catch (error) {
		return [
			{
				...base,
				status: "unavailable",
				statusDetail:
					error instanceof Error ? error.message : "Failed to fetch usage.",
				windows: [],
			},
		];
	}
}
