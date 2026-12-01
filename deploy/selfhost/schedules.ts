// Creates the API's scheduled jobs in QStash, which paradev.com keeps in the
// Upstash console. The QStash dev server forgets them on restart, so --watch
// checks again every few minutes and re-creates any that are missing.
//
//   bun deploy/selfhost/schedules.ts [--watch]
//
// Needs QSTASH_URL, QSTASH_TOKEN and NEXT_PUBLIC_API_URL.

export const SCHEDULES = [
	{
		id: "automations-evaluate",
		path: "/api/automations/evaluate",
		cron: "* * * * *",
	},
	{
		id: "linear-sweep-abandoned",
		path: "/api/integrations/linear/jobs/sweep-abandoned",
		cron: "*/5 * * * *",
	},
	{
		id: "ingest-enforce-retention",
		path: "/api/ingest/jobs/enforce-retention",
		cron: "*/15 * * * *",
	},
	{
		id: "cloud-reconcile-usage",
		path: "/api/cloud-workspaces/jobs/reconcile-usage",
		cron: "*/30 * * * *",
	},
	{
		id: "cloud-renew-chatgpt-sign-ins",
		path: "/api/cloud-workspaces/jobs/renew-chatgpt-sign-ins",
		cron: "0 * * * *",
	},
	{
		id: "linear-refresh-tokens",
		path: "/api/integrations/linear/jobs/refresh-tokens",
		cron: "10 * * * *",
	},
	{
		id: "teams-renew-subscriptions",
		path: "/api/integrations/microsoft-teams/jobs/renew-subscriptions",
		cron: "20 * * * *",
	},
	{
		id: "ingest-maintain-partitions",
		path: "/api/ingest/jobs/maintain-partitions",
		cron: "0 2 * * *",
	},
	{
		id: "account-purge-expired-deletions",
		path: "/api/account/jobs/purge-expired-deletions",
		cron: "0 3 * * *",
	},
	{
		id: "google-renew-watches",
		path: "/api/integrations/google/jobs/renew-watches",
		cron: "0 4 * * *",
	},
	{ id: "files-sweep", path: "/api/files/jobs/sweep", cron: "0 5 * * *" },
	{
		id: "environments-daily-builds",
		path: "/api/environments/jobs/daily-builds",
		cron: "0 9 * * *",
	},
] as const;

const WATCH_INTERVAL_MS = 5 * 60_000;

function required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value.replace(/\/+$/, "");
}

async function ensureSchedules(): Promise<void> {
	const qstashUrl = required("QSTASH_URL");
	const apiUrl = required("NEXT_PUBLIC_API_URL");
	const headers = { Authorization: `Bearer ${required("QSTASH_TOKEN")}` };

	const listed = await fetch(`${qstashUrl}/v2/schedules`, { headers });
	if (!listed.ok) {
		throw new Error(
			`listing schedules failed: ${listed.status} ${await listed.text()}`,
		);
	}
	const existing = new Set(
		((await listed.json()) as { scheduleId: string }[]).map(
			(s) => s.scheduleId,
		),
	);

	for (const schedule of SCHEDULES) {
		if (existing.has(schedule.id)) continue;
		const created = await fetch(
			`${qstashUrl}/v2/schedules/${apiUrl}${schedule.path}`,
			{
				method: "POST",
				headers: {
					...headers,
					"Upstash-Cron": schedule.cron,
					"Upstash-Schedule-Id": schedule.id,
				},
			},
		);
		if (!created.ok) {
			throw new Error(
				`creating ${schedule.id} failed: ${created.status} ${await created.text()}`,
			);
		}
		console.log(`[schedules] created ${schedule.id} (${schedule.cron})`);
	}
}

if (import.meta.main) {
	const watch = process.argv.includes("--watch");
	do {
		try {
			await ensureSchedules();
		} catch (error) {
			console.error("[schedules]", error);
			if (!watch) process.exit(1);
		}
		if (watch) await Bun.sleep(WATCH_INTERVAL_MS);
	} while (watch);
}
