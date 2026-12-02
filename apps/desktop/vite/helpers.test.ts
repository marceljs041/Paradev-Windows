import { expect, test } from "bun:test";
import { defineEnv } from "./helpers";

test("defineEnv treats an empty value as unset", () => {
	expect(defineEnv("", "https://fallback.test")).toBe(
		'"https://fallback.test"',
	);
	expect(defineEnv("")).toBeUndefined();
	expect(defineEnv("https://set.test", "https://fallback.test")).toBe(
		'"https://set.test"',
	);
});
