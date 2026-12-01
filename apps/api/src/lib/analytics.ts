import {
	SELF_HOSTED_FEATURE_FLAG_OVERRIDES,
	serverPostHogKey,
	withFeatureFlagOverrides,
} from "@superset/shared/self-hosted-flags";
import { PostHog } from "posthog-node";
import { env } from "@/env";

const selfHosted = env.SELF_HOSTED === "true";

const { apiKey, disabled } = serverPostHogKey(env.NEXT_PUBLIC_POSTHOG_KEY);
const client = new PostHog(apiKey, {
	host: env.NEXT_PUBLIC_POSTHOG_HOST,
	flushAt: 1,
	flushInterval: 0,
	disabled,
});

export const posthog = selfHosted
	? withFeatureFlagOverrides(client, SELF_HOSTED_FEATURE_FLAG_OVERRIDES)
	: client;
