import { describe, expect, test } from "bun:test";
import {
	MACHINE_SIZES,
	offeredMachineSizes,
	planAllowsAutomations,
	planAllowsTriggerKind,
} from "@superset/shared/billing";
import { LAUNCHED_TRIGGER_KINDS } from "@superset/shared/constants";
import { BILLING_DISABLED_STATE } from "./billing-state";

describe("BILLING_DISABLED_STATE", () => {
	test("passes every plan gate", () => {
		const { tier, status, environmentLimit, gatedMachineSizes, cloudUsage } =
			BILLING_DISABLED_STATE;
		expect(tier).toBe("enterprise");
		expect(status).toBe("active");
		expect(planAllowsAutomations(tier)).toBe(true);
		for (const kind of LAUNCHED_TRIGGER_KINDS) {
			expect(planAllowsTriggerKind(tier, kind)).toBe(true);
		}
		expect(offeredMachineSizes(gatedMachineSizes)).toEqual([...MACHINE_SIZES]);
		expect(environmentLimit).toBe("unlimited");
		expect(cloudUsage).toBeNull();
	});
});
