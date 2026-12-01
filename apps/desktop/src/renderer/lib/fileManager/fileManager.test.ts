import { describe, expect, test } from "bun:test";
import { getFileManagerMessages } from "./fileManager";

describe("getFileManagerMessages", () => {
	test("names the platform's own file manager", () => {
		expect(getFileManagerMessages("mac").revealIn.message).toBe(
			"Reveal in Finder",
		);
		expect(getFileManagerMessages("windows").revealIn.message).toBe(
			"Reveal in File Explorer",
		);
		expect(getFileManagerMessages("linux").revealIn.message).toBe(
			"Show in Files",
		);
	});
});
