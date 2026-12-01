import { describe, expect, test } from "bun:test";
import { FEATURE_FLAGS } from "./constants";
import {
	SELF_HOSTED_FEATURE_FLAG_OVERRIDES,
	withFeatureFlagOverrides,
} from "./self-hosted-flags";

function fakeClient() {
	return {
		captured: [] as string[],
		async isFeatureEnabled(_flag: string): Promise<boolean | undefined> {
			return undefined;
		},
		async getFeatureFlag(_flag: string): Promise<string | boolean | undefined> {
			return "control";
		},
		async getFeatureFlagPayload(_flag: string): Promise<unknown> {
			return { from: "posthog" };
		},
		capture(event: string) {
			this.captured.push(event);
		},
	};
}

describe("withFeatureFlagOverrides", () => {
	test("turns on the listed flags and leaves the rest to PostHog", async () => {
		const client = withFeatureFlagOverrides(fakeClient(), {
			flags: ["on-flag"],
			payloads: { "on-flag": ["github"] },
		});
		expect(await client.isFeatureEnabled("on-flag")).toBe(true);
		expect(await client.getFeatureFlag("on-flag")).toBe(true);
		expect(await client.getFeatureFlagPayload("on-flag")).toEqual(["github"]);
		expect(await client.isFeatureEnabled("other")).toBeUndefined();
		expect(await client.getFeatureFlag("other")).toBe("control");
		expect(await client.getFeatureFlagPayload("other")).toEqual({
			from: "posthog",
		});
		client.capture("event");
		expect(client.captured).toEqual(["event"]);
	});
});

describe("SELF_HOSTED_FEATURE_FLAG_OVERRIDES", () => {
	test("leaves domain moves and the hiring banner off", () => {
		const { flags, payloads } = SELF_HOSTED_FEATURE_FLAG_OVERRIDES;
		expect(flags).toContain(FEATURE_FLAGS.CLOUD_WORKSPACES);
		expect(flags).not.toContain(FEATURE_FLAGS.WEB_DOMAIN_MOVE);
		expect(flags).not.toContain(FEATURE_FLAGS.HIRING_BANNER);
		expect(payloads[FEATURE_FLAGS.AUTOMATION_EVENT_TRIGGERS]).toContain(
			"github",
		);
	});
});
