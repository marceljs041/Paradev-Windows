import { serverPostHogKey } from "@superset/shared/self-hosted-flags";
import { PostHog } from "posthog-node";

import { env } from "@/env";

// One server-side client for the whole app. flushAt: 1 / flushInterval: 0 because
// serverless functions are short-lived and would otherwise drop buffered events.
const { apiKey, disabled } = serverPostHogKey(env.NEXT_PUBLIC_POSTHOG_KEY);
export const posthogServer = new PostHog(apiKey, {
	host: env.NEXT_PUBLIC_POSTHOG_HOST,
	flushAt: 1,
	flushInterval: 0,
	disabled,
});
