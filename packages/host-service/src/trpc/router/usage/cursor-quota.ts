/** Cursor plan usage from the same login `cursor-agent` uses. */
import { platform } from "node:os";
import { readCursorAccessToken } from "./history/cursor";
import type { UsageAccount, UsageQuotaWindow } from "./types";

const DASHBOARD_URL = "https://api2.cursor.sh/aiserver.v1";
const FETCH_TIMEOUT_MS = 10_000;

interface CursorPeriodUsage {
	billingCycleEnd?: string;
	planUsage?: {
		includedSpend?: number;
		limit?: number;
		autoPercentUsed?: number;
		apiPercentUsed?: number;
	};
}

function percent(value: number): number {
	return Math.round(Math.max(0, Math.min(100, value)));
}

export function mapCursorQuotaWindows(
	usage: CursorPeriodUsage,
): UsageQuotaWindow[] {
	const plan = usage.planUsage;
	if (!plan) return [];
	const cycleEnd = Number(usage.billingCycleEnd);
	const resetsAt =
		Number.isFinite(cycleEnd) && cycleEnd > 0 ? new Date(cycleEnd) : null;
	const windows: UsageQuotaWindow[] = [];
	if (
		typeof plan.includedSpend === "number" &&
		typeof plan.limit === "number" &&
		plan.limit > 0
	) {
		windows.push({
			id: "monthly",
			label: "Monthly — Included usage",
			usedPercent: percent((plan.includedSpend / plan.limit) * 100),
			resetsAt,
		});
	}
	if (typeof plan.autoPercentUsed === "number") {
		windows.push({
			id: "monthly:auto",
			label: "Auto and Composer",
			usedPercent: percent(plan.autoPercentUsed),
			resetsAt,
		});
	}
	if (typeof plan.apiPercentUsed === "number") {
		windows.push({
			id: "monthly:api",
			label: "API models",
			usedPercent: percent(plan.apiPercentUsed),
			resetsAt,
		});
	}
	return windows;
}

async function dashboardCall<T>(
	method: string,
	token: string,
): Promise<{ status: number; data: T | null }> {
	const response = await fetch(`${DASHBOARD_URL}.${method}`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		body: "{}",
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (!response.ok) return { status: response.status, data: null };
	return { status: response.status, data: (await response.json()) as T };
}

export async function fetchCursorAccounts(): Promise<UsageAccount[]> {
	const token = await readCursorAccessToken();
	if (!token) return [];
	const base = {
		agent: "cursor" as const,
		credentialKind: "subscription" as const,
		accountKey: "cursor:default",
		sourceLabel: platform() === "darwin" ? "Keychain" : "auth.json",
		creditsBalance: null,
		extraUsage: null,
		selection: null,
		isDefault: false,
		fetchedAt: new Date(),
	};
	try {
		const [usage, plan, email] = await Promise.all([
			dashboardCall<CursorPeriodUsage>(
				"DashboardService/GetCurrentPeriodUsage",
				token,
			),
			dashboardCall<{ planInfo?: { planName?: string } }>(
				"DashboardService/GetPlanInfo",
				token,
			).catch(() => ({ status: 0, data: null })),
			dashboardCall<{ email?: string }>("AuthService/GetEmail", token).catch(
				() => ({ status: 0, data: null }),
			),
		]);
		const identity = {
			...base,
			email: email.data?.email ?? null,
			plan: plan.data?.planInfo?.planName ?? null,
		};
		if (usage.status === 401) {
			return [
				{
					...identity,
					status: "token_expired",
					statusDetail:
						"Cursor sign-in expired — run `cursor-agent login` to refresh it.",
					windows: [],
				},
			];
		}
		const windows = usage.data ? mapCursorQuotaWindows(usage.data) : [];
		if (windows.length > 0)
			return [{ ...identity, status: "ok", statusDetail: null, windows }];
		return [
			{
				...identity,
				status: "unavailable",
				statusDetail: usage.data
					? "Cursor does not report included usage for this plan."
					: `Usage endpoint returned ${usage.status}.`,
				windows: [],
			},
		];
	} catch (error) {
		return [
			{
				...base,
				email: null,
				plan: null,
				status: "unavailable",
				statusDetail:
					error instanceof Error ? error.message : "Failed to fetch usage.",
				windows: [],
			},
		];
	}
}
