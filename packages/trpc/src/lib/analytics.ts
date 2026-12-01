import {
	SELF_HOSTED_FEATURE_FLAG_OVERRIDES,
	serverPostHogKey,
	withFeatureFlagOverrides,
} from "@superset/shared/self-hosted-flags";
import { PostHog } from "posthog-node";
import { env } from "../env";

export const selfHosted = env.SELF_HOSTED === "true";

// Singleton — all server-side product event captures go through this client.
// flushAt: 1, flushInterval: 0 mirrors apps/api/src/lib/analytics.ts so we
// don't lose events on short-lived processes (Vercel functions, edge handlers).
const { apiKey, disabled } = serverPostHogKey(env.NEXT_PUBLIC_POSTHOG_KEY);
const client = new PostHog(apiKey, {
	host: env.NEXT_PUBLIC_POSTHOG_HOST,
	flushAt: 1,
	flushInterval: 0,
	featureFlagsRequestTimeoutMs: 10_000,
	disabled,
});

export const posthog = selfHosted
	? withFeatureFlagOverrides(client, SELF_HOSTED_FEATURE_FLAG_OVERRIDES)
	: client;
