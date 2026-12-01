import { serverPostHogKey } from "@superset/shared/self-hosted-flags";
import { PostHog } from "posthog-node";

import { env } from "../env";

// Singleton — every server-side capture in this package goes through it.
// flushAt: 1, flushInterval: 0 mirrors packages/trpc and apps/api so events
// survive short-lived processes (Vercel functions, edge handlers). The request
// timeout is bounded because this client is awaited inside request handlers
// (signup, Stripe webhooks) where a slow PostHog must not stall the caller.
const { apiKey, disabled } = serverPostHogKey(env.NEXT_PUBLIC_POSTHOG_KEY);
export const posthog = new PostHog(apiKey, {
	host: env.NEXT_PUBLIC_POSTHOG_HOST,
	flushAt: 1,
	flushInterval: 0,
	requestTimeout: 3000,
	disabled,
});
