import { describe, expect, it } from "bun:test";
import { mapCursorQuotaWindows } from "./cursor-quota";

describe("mapCursorQuotaWindows", () => {
	it("maps included spend and the Auto and API pools to the billing cycle", () => {
		const windows = mapCursorQuotaWindows({
			billingCycleEnd: "1797847376000",
			planUsage: {
				includedSpend: 4412,
				limit: 40000,
				autoPercentUsed: 1.47,
				apiPercentUsed: 0,
			},
		});
		expect(windows.map(({ id, usedPercent }) => [id, usedPercent])).toEqual([
			["monthly", 11],
			["monthly:auto", 1],
			["monthly:api", 0],
		]);
		expect(windows[0]?.resetsAt?.getTime()).toBe(1797847376000);
	});

	it("returns no windows for a plan without included usage", () => {
		expect(mapCursorQuotaWindows({})).toEqual([]);
		expect(
			mapCursorQuotaWindows({ planUsage: { includedSpend: 5, limit: 0 } }),
		).toEqual([]);
	});
});
