import {
	type FeatureFlagOverrides,
	SELF_HOSTED_FEATURE_FLAG_OVERRIDES,
} from "@superset/shared/self-hosted-flags";
import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod";
import { posthog, selfHosted } from "../../lib/analytics";
import { personProcedure } from "../../trpc";

export const analyticsRouter = {
	captureEvent: personProcedure
		.input(
			z.object({
				source: z.string().min(1).max(50),
				event: z.string().min(1).max(200),
				properties: z.record(z.string(), z.unknown()).optional(),
			}),
		)
		.mutation(({ ctx, input }) => {
			const augmented = ctx.session.session as typeof ctx.session.session & {
				plan?: string | null;
			};
			posthog.capture({
				distinctId: ctx.session.user.id,
				event: input.event,
				properties: {
					...(input.properties ?? {}),
					source: input.source,
					plan: augmented.plan ?? null,
					active_organization_id: ctx.activeOrganizationId,
				},
				groups: ctx.activeOrganizationId
					? { organization: ctx.activeOrganizationId }
					: undefined,
			});
			return { ok: true };
		}),

	// Server-side feature-flag payload lookup for the authenticated user. Lets
	// clients without a PostHog SDK (e.g. the CLI binary) evaluate flags
	// without us baking the PostHog project key into their build. Returns
	// `null` when the flag is off or has no payload configured.
	featureFlagPayload: personProcedure
		.input(z.object({ key: z.string().min(1).max(100) }))
		.query(async ({ ctx, input }) => {
			try {
				const payload = await posthog.getFeatureFlagPayload(
					input.key,
					ctx.session.user.id,
				);
				return payload ?? null;
			} catch {
				return null;
			}
		}),

	// Flags a self-hosted server turns on for every client, which apply them
	// over PostHog's answers. Null on paradev.com, where PostHog decides.
	featureFlagOverrides: personProcedure.query(
		(): FeatureFlagOverrides | null =>
			selfHosted ? SELF_HOSTED_FEATURE_FLAG_OVERRIDES : null,
	),
} satisfies TRPCRouterRecord;
