import { CANONICAL_URLS } from "@superset/shared/constants";
import { useEffect } from "react";
import { env } from "renderer/env.renderer";
import { cloudTrpc } from "renderer/lib/cloud-trpc";
import { applyFeatureFlagOverrides } from "renderer/lib/posthog";

/** Paradev's own API has no override list; only a self-hosted server serves one. */
const PARADEV_APIS = new Set([CANONICAL_URLS.API, "https://api.paradev.com"]);
const selfHostedApi = !PARADEV_APIS.has(env.NEXT_PUBLIC_API_URL);

export function SelfHostedFlagOverrides() {
	const { data: overrides } = cloudTrpc.analytics.featureFlagOverrides.useQuery(
		undefined,
		{
			enabled: selfHostedApi,
			staleTime: Number.POSITIVE_INFINITY,
			retry: false,
		},
	);

	useEffect(() => {
		if (overrides) applyFeatureFlagOverrides(overrides);
	}, [overrides]);

	return null;
}
