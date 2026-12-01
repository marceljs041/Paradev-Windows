import { FEATURE_FLAGS, LAUNCHED_TRIGGER_KINDS } from "./constants";

export interface FeatureFlagOverrides {
	flags: string[];
	payloads: Record<string, string[]>;
}

/**
 * The product features a self-hosted server turns on, which PostHog release
 * conditions decide on paradev.com. Domain moves, banners, internal logging
 * and unfinished features stay off.
 */
export const SELF_HOSTED_FEATURE_FLAG_OVERRIDES: FeatureFlagOverrides = {
	flags: [
		FEATURE_FLAGS.CLOUD_WORKSPACES,
		FEATURE_FLAGS.CLOUD_USAGE,
		FEATURE_FLAGS.WORKSPACE_MOVES,
		FEATURE_FLAGS.WORKSPACE_CONFIG_TOML,
		FEATURE_FLAGS.CHANNELS,
		FEATURE_FLAGS.PLUGINS,
		FEATURE_FLAGS.MOBILE_VOICE_MODE,
		FEATURE_FLAGS.SLACK_THREAD_FOLLOW_UPS,
		FEATURE_FLAGS.STACKED_PULL_REQUESTS,
		FEATURE_FLAGS.PDEV_AGENT,
		FEATURE_FLAGS.AUTOMATION_EVENT_TRIGGERS,
	],
	payloads: {
		[FEATURE_FLAGS.AUTOMATION_EVENT_TRIGGERS]: LAUNCHED_TRIGGER_KINDS.filter(
			(kind) => kind !== "schedule",
		),
	},
};

/** The key a self-hosted server sets when it has no PostHog project (env schemas require one). */
export const NO_POSTHOG_PROJECT_KEY = "phc_no_posthog_project";

/**
 * posthog-node refuses an empty key. A server without a PostHog project (a
 * self-hosted one) gets a placeholder key and a client that sends nothing.
 */
export function serverPostHogKey(key: string | undefined): {
	apiKey: string;
	disabled: boolean;
} {
	return key && key !== NO_POSTHOG_PROJECT_KEY
		? { apiKey: key, disabled: false }
		: { apiKey: NO_POSTHOG_PROJECT_KEY, disabled: true };
}

interface FlagClient {
	isFeatureEnabled(
		flag: string,
		...rest: never[]
	): Promise<boolean | undefined>;
	getFeatureFlag(
		flag: string,
		...rest: never[]
	): Promise<string | boolean | undefined>;
	getFeatureFlagPayload(flag: string, ...rest: never[]): Promise<unknown>;
}

/** A server PostHog client whose answer for each overridden flag is on. */
export function withFeatureFlagOverrides<T extends FlagClient>(
	client: T,
	overrides: FeatureFlagOverrides,
): T {
	const enabled = new Set(overrides.flags);
	return new Proxy(client, {
		get(target, property, receiver) {
			if (property === "isFeatureEnabled" || property === "getFeatureFlag") {
				return (flag: string, ...rest: never[]) =>
					enabled.has(flag)
						? Promise.resolve(true)
						: target[property](flag, ...rest);
			}
			if (property === "getFeatureFlagPayload") {
				return (flag: string, ...rest: never[]) =>
					flag in overrides.payloads
						? Promise.resolve(overrides.payloads[flag])
						: target.getFeatureFlagPayload(flag, ...rest);
			}
			const value = Reflect.get(target, property, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}
