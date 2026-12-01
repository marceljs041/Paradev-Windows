import { describe, expect, test } from "bun:test";
import { commandPathOf } from "./plugin";

describe("commandPathOf", () => {
	test("reads the command path from either separator", () => {
		expect(commandPathOf("ws/list/command.ts")).toEqual(["ws", "list"]);
		expect(commandPathOf("ws\\list\\command.ts")).toEqual(["ws", "list"]);
		expect(commandPathOf("command.ts")).toEqual([]);
	});
});
