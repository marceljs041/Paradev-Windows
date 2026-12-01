import { describe, expect, test } from "bun:test";
import { matchesHost } from "./agent";
import { deriveBoxKey, sameKey } from "./protocol";

describe("box agent", () => {
	test("sends only credential hosts to the egress proxy", () => {
		const hosts = ["api.anthropic.com", "*.githubusercontent.com"];
		expect(matchesHost("API.anthropic.com", hosts)).toBe(true);
		expect(matchesHost("raw.githubusercontent.com", hosts)).toBe(true);
		expect(matchesHost("githubusercontent.com", hosts)).toBe(false);
		expect(matchesHost("anthropic.com", hosts)).toBe(false);
		expect(matchesHost("evil-api.anthropic.com.example", hosts)).toBe(false);
	});

	test("a box's key works for that box only", () => {
		const key = deriveBoxKey("control-secret", "ws-1");
		expect(sameKey(key, deriveBoxKey("control-secret", "ws-1"))).toBe(true);
		expect(sameKey(key, deriveBoxKey("control-secret", "ws-2"))).toBe(false);
		expect(sameKey("short", key)).toBe(false);
	});
});
