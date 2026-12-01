import { shellQuote } from "../shell-quote";

/**
 * The server addresses this CLI was pointed at with environment variables (a
 * self-hosted server), so a host it sets up talks to the same server. Empty
 * when they are unset, so a paradev.com host keeps the CLI's defaults.
 */
export function serverEnv(
	source: Record<string, string | undefined> = process.env,
): Record<string, string> {
	const values: [string, string | undefined][] = [
		["SUPERSET_API_URL", source.SUPERSET_API_URL || source.PARADEV_API_URL],
		["SUPERSET_WEB_URL", source.SUPERSET_WEB_URL],
		["RELAY_URL", source.RELAY_URL],
		["REALTIME_URL", source.REALTIME_URL],
	];
	return Object.fromEntries(
		values.filter((entry): entry is [string, string] => Boolean(entry[1])),
	);
}

/** `NAME='value' ` words that set the server addresses for one remote command. */
export function serverEnvPrefix(entries: Record<string, string>): string {
	return Object.entries(entries)
		.map(([name, value]) => `${name}=${shellQuote(value)} `)
		.join("");
}
