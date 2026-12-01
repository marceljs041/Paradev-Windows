import { describe, expect, test } from "bun:test";
import type { NetworkPolicy } from "@vercel/sandbox";
import { decide, rulesForHost, transformedHosts } from "./rules";

const policy: NetworkPolicy = {
	allow: {
		"api.anthropic.com": [
			{
				match: {
					headers: [
						{ key: { exact: "x-api-key" }, value: { exact: "placeholder" } },
					],
				},
				transform: [{ headers: { "x-api-key": "sk-real" } }],
			},
		],
		"github.com": [
			{ transform: [{ headers: { Authorization: "Basic abc" } }] },
		],
		"*.example.com": [
			{ match: { path: { startsWith: "/ok" } }, transform: [] },
			{ response: { statusCode: 403 } },
		],
		"*": [],
	},
};

const request = (
	headers: Record<string, string> = {},
	path = "/",
	method = "GET",
) => ({ method, path, query: new URLSearchParams(), headers });

describe("egress rules", () => {
	test("lists only the hosts that rewrite requests", () => {
		expect(transformedHosts(policy)).toEqual([
			"api.anthropic.com",
			"github.com",
			"*.example.com",
		]);
		expect(transformedHosts("allow-all")).toEqual([]);
	});

	test("swaps a placeholder only when the box presents it", () => {
		const rules = rulesForHost(policy, "API.anthropic.com");
		expect(decide(rules, request({ "x-api-key": "placeholder" }))).toEqual({
			kind: "forward",
			setHeaders: { "x-api-key": "sk-real" },
		});
		expect(decide(rules, request({ "x-api-key": "other" }))).toEqual({
			kind: "forward",
			setHeaders: {},
		});
	});

	test("the first matching rule claims the request", () => {
		const rules = rulesForHost(policy, "api.example.com");
		expect(decide(rules, request({}, "/ok/1")).kind).toBe("forward");
		expect(decide(rules, request({}, "/no"))).toMatchObject({
			kind: "respond",
			statusCode: 403,
		});
		expect(rulesForHost(policy, "unlisted.org")).toEqual([]);
	});
});
