import { describe, expect, it } from "bun:test";
import { cursorApproval, cursorAutoReply } from "./cursor";

const question = {
	toolCallId: "tool-1",
	questions: [
		{
			id: "db",
			prompt: "Which database?",
			options: [
				{ id: "pg", label: "Postgres" },
				{ id: "sqlite", label: "SQLite" },
			],
		},
		{
			id: "extras",
			prompt: "Extras?",
			allowMultiple: true,
			options: [
				{ id: "redis", label: "Redis" },
				{ id: "queue", label: "Queue" },
			],
		},
	],
};

describe("cursorApproval", () => {
	it("asks cursor/ask_question as a form and answers with the chosen option ids", () => {
		const approval = cursorApproval("cursor/ask_question", question);
		expect(approval?.toolCallId).toBe("tool-1");
		expect(approval?.item.form?.fields.map((field) => field.input)).toEqual([
			"single",
			"multi",
		]);
		expect(
			approval?.outcome({
				type: "form",
				values: { db: "pg", extras: ["redis", "queue"] },
			}),
		).toEqual({
			outcome: "answered",
			answers: [
				{ questionId: "db", selectedOptionIds: ["pg"] },
				{ questionId: "extras", selectedOptionIds: ["redis", "queue"] },
			],
		});
	});

	it("skips a declined question and cancels a cancelled one", () => {
		const approval = cursorApproval("cursor/ask_question", question);
		expect(approval?.outcome({ type: "decline" })).toEqual({
			outcome: "skipped",
		});
		expect(approval?.outcome({ type: "cancel" })).toEqual({
			outcome: "cancelled",
		});
	});

	it("shows cursor/create_plan with its steps and maps the choice", () => {
		const approval = cursorApproval("cursor/create_plan", {
			toolCallId: "tool-2",
			name: "Add auth",
			plan: "## Steps",
			todos: [{ id: "1", content: "Add login", status: "pending" }],
		});
		expect(approval?.item.title).toBe("Plan: Add auth");
		expect(approval?.item.detail).toEqual([
			{ type: "text", text: "## Steps\n\n- Add login" },
		]);
		expect(approval?.outcome({ type: "option", optionId: "accept" })).toEqual({
			outcome: "accepted",
		});
		expect(approval?.outcome({ type: "decline" })).toEqual({
			outcome: "rejected",
		});
		expect(approval?.outcome({ type: "cancel" })).toEqual({
			outcome: "cancelled",
		});
	});

	it("ignores other methods and malformed params", () => {
		expect(cursorApproval("session/request_permission", {})).toBeNull();
		expect(cursorApproval("cursor/ask_question", { questions: [] })).toBeNull();
	});
});

describe("cursorAutoReply", () => {
	it("accepts cursor/update_todos and nothing else", () => {
		const todos = [{ id: "1", content: "x", status: "completed" }];
		expect(cursorAutoReply("cursor/update_todos", { todos })).toEqual({
			outcome: "accepted",
			todos,
		});
		expect(cursorAutoReply("cursor/task", {})).toBeNull();
	});
});
