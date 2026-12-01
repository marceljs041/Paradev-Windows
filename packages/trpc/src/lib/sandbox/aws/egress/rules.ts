import type {
	NetworkPolicy,
	NetworkPolicyKeyValueMatcher,
	NetworkPolicyMatcher,
	NetworkPolicyRule,
} from "@vercel/sandbox";

/**
 * The part of Vercel's firewall semantics the claim uses: per host, rules run
 * in order and the first whose match passes claims the request; it then sets
 * headers or answers itself. The policy is built by credentials.ts unchanged.
 */

export interface EgressRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: Record<string, string | undefined>;
}

export type EgressDecision =
	| { kind: "forward"; setHeaders: Record<string, string> }
	| {
			kind: "respond";
			statusCode: number;
			headers: Record<string, string>;
			body?: string;
			contentType?: string;
	  };

/** The hosts whose requests carry a credential, so the box routes only them to the proxy. */
export function transformedHosts(policy: NetworkPolicy | undefined): string[] {
	if (!policy || typeof policy === "string" || Array.isArray(policy.allow)) {
		return [];
	}
	return Object.entries(policy.allow ?? {})
		.filter(([host, rules]) => host !== "*" && rules.length > 0)
		.map(([host]) => host.toLowerCase());
}

export function rulesForHost(
	policy: NetworkPolicy | undefined,
	host: string,
): NetworkPolicyRule[] {
	if (!policy || typeof policy === "string" || Array.isArray(policy.allow)) {
		return [];
	}
	const allow = policy.allow ?? {};
	const wanted = host.toLowerCase();
	for (const [pattern, rules] of Object.entries(allow)) {
		if (pattern !== "*" && hostMatches(pattern.toLowerCase(), wanted)) {
			return rules;
		}
	}
	return [];
}

function hostMatches(pattern: string, host: string): boolean {
	if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
	return pattern === host;
}

function valueMatches(matcher: NetworkPolicyMatcher, value: string): boolean {
	if ("exact" in matcher && matcher.exact !== undefined) {
		return value === matcher.exact;
	}
	if ("startsWith" in matcher && matcher.startsWith !== undefined) {
		return value.startsWith(matcher.startsWith);
	}
	if ("regex" in matcher && matcher.regex !== undefined) {
		return new RegExp(matcher.regex).test(value);
	}
	return true;
}

function entriesMatch(
	matchers: NetworkPolicyKeyValueMatcher[],
	entries: [string, string][],
): boolean {
	return matchers.every((matcher) =>
		entries.some(
			([key, value]) =>
				(!matcher.key || valueMatches(matcher.key, key)) &&
				(!matcher.value || valueMatches(matcher.value, value)),
		),
	);
}

function ruleMatches(rule: NetworkPolicyRule, request: EgressRequest): boolean {
	const match = rule.match;
	if (!match) return true;
	if (match.path && !valueMatches(match.path, request.path)) return false;
	if (
		match.method &&
		!match.method.some((method) => method.toUpperCase() === request.method)
	) {
		return false;
	}
	if (match.headers) {
		const headers = Object.entries(request.headers)
			.filter((entry): entry is [string, string] => entry[1] !== undefined)
			.map(([key, value]) => [key.toLowerCase(), value] as [string, string]);
		const lowered = match.headers.map((matcher) => ({
			...matcher,
			key:
				matcher.key && "exact" in matcher.key && matcher.key.exact
					? { exact: matcher.key.exact.toLowerCase() }
					: matcher.key,
		}));
		if (!entriesMatch(lowered, headers)) return false;
	}
	if (
		match.queryString &&
		!entriesMatch(match.queryString, [...request.query])
	) {
		return false;
	}
	return true;
}

export function decide(
	rules: NetworkPolicyRule[],
	request: EgressRequest,
): EgressDecision {
	for (const rule of rules) {
		if (!ruleMatches(rule, request)) continue;
		if (rule.response) {
			return {
				kind: "respond",
				statusCode: rule.response.statusCode,
				headers: rule.response.headers ?? {},
				body: rule.response.body,
				contentType: rule.response.contentType,
			};
		}
		const setHeaders: Record<string, string> = {};
		for (const transform of rule.transform ?? []) {
			Object.assign(setHeaders, transform.headers ?? {});
		}
		return { kind: "forward", setHeaders };
	}
	return { kind: "forward", setHeaders: {} };
}
