import { describe, expect, test } from "bun:test";
import {
	ipcEndpointExists,
	isNamedPipePath,
	namedPipePath,
} from "./ipc-endpoint.ts";

describe("ipc-endpoint", () => {
	test("builds a local named pipe path", () => {
		expect(namedPipePath("superset-ptyd-abc")).toBe(
			"\\\\.\\pipe\\superset-ptyd-abc",
		);
	});

	test("detects named pipes and rejects socket files", () => {
		expect(isNamedPipePath("\\\\.\\pipe\\superset-ptyd-abc")).toBe(true);
		expect(isNamedPipePath("\\\\?\\PIPE\\superset-ptyd-abc")).toBe(true);
		expect(isNamedPipePath("/tmp/superset-ptyd-abc.sock")).toBe(false);
		expect(isNamedPipePath("C:\\Users\\me\\ptyd.sock")).toBe(false);
	});

	test("finds a pipe by name in the pipe namespace", () => {
		const listPipes = () => ["other", "Superset-PTYD-abc"];
		expect(ipcEndpointExists("\\\\.\\pipe\\superset-ptyd-abc", listPipes)).toBe(
			true,
		);
		expect(ipcEndpointExists("\\\\.\\pipe\\superset-ptyd-xyz", listPipes)).toBe(
			false,
		);
	});
});
