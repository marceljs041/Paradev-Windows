import type { ApprovalRequest, Decision } from "@superset/chat/protocol";
import { z } from "zod";

export const CURSOR_ASK_QUESTION_METHOD = "cursor/ask_question";
export const CURSOR_CREATE_PLAN_METHOD = "cursor/create_plan";
export const CURSOR_UPDATE_TODOS_METHOD = "cursor/update_todos";

const ACCEPT_PLAN_OPTION = "accept";
const REJECT_PLAN_OPTION = "reject";

const askQuestionParamsSchema = z.looseObject({
	toolCallId: z.string().optional(),
	title: z.string().optional(),
	questions: z
		.array(
			z.looseObject({
				id: z.string().min(1),
				prompt: z.string(),
				options: z.array(
					z.looseObject({ id: z.string().min(1), label: z.string() }),
				),
				allowMultiple: z.boolean().optional(),
			}),
		)
		.min(1),
});

const todoSchema = z.looseObject({
	id: z.string().optional(),
	content: z.string(),
	status: z.string().optional(),
});

const createPlanParamsSchema = z.looseObject({
	toolCallId: z.string().optional(),
	name: z.string().optional(),
	overview: z.string().optional(),
	plan: z.string(),
	todos: z.array(todoSchema).optional(),
});

const updateTodosParamsSchema = z.looseObject({
	todos: z.array(todoSchema).optional(),
});

export type CursorApproval = {
	toolCallId: string | null;
	item: Pick<ApprovalRequest, "title" | "detail" | "options" | "form">;
	outcome: (decision: Decision) => unknown;
};

/** Cursor's blocking extension requests, as an approval the chat can answer. */
export function cursorApproval(
	method: string,
	params: unknown,
): CursorApproval | null {
	if (method === CURSOR_ASK_QUESTION_METHOD) return askQuestion(params);
	if (method === CURSOR_CREATE_PLAN_METHOD) return createPlan(params);
	return null;
}

/** A reply to Cursor requests that need no user input; null for any other method. */
export function cursorAutoReply(method: string, params: unknown): unknown {
	if (method !== CURSOR_UPDATE_TODOS_METHOD) return null;
	const parsed = updateTodosParamsSchema.safeParse(params);
	return {
		outcome: "accepted",
		todos: parsed.success ? (parsed.data.todos ?? []) : [],
	};
}

function askQuestion(params: unknown): CursorApproval | null {
	const parsed = askQuestionParamsSchema.safeParse(params);
	if (!parsed.success) return null;
	const { questions } = parsed.data;
	const message =
		parsed.data.title ??
		(questions.length === 1 ? questions[0]?.prompt : undefined) ??
		"Cursor has a question";
	return {
		toolCallId: parsed.data.toolCallId ?? null,
		item: {
			title: message,
			form: {
				message,
				fields: questions.map((question) => ({
					id: question.id,
					title: question.prompt,
					input: question.allowMultiple ? "multi" : "single",
					required: true,
					options: question.options.map((option) => ({
						value: option.id,
						label: option.label,
					})),
				})),
			},
		},
		outcome: (decision) => {
			if (decision.type === "cancel") return { outcome: "cancelled" };
			if (decision.type !== "form") return { outcome: "skipped" };
			return {
				outcome: "answered",
				answers: questions.map((question) => {
					const value = decision.values[question.id];
					return {
						questionId: question.id,
						selectedOptionIds: Array.isArray(value)
							? value
							: value
								? [value]
								: [],
					};
				}),
			};
		},
	};
}

function createPlan(params: unknown): CursorApproval | null {
	const parsed = createPlanParamsSchema.safeParse(params);
	if (!parsed.success) return null;
	const { name, overview, plan, todos } = parsed.data;
	const steps = (todos ?? []).map((todo) => `- ${todo.content}`).join("\n");
	const body = [overview, plan, steps].filter(Boolean).join("\n\n");
	return {
		toolCallId: parsed.data.toolCallId ?? null,
		item: {
			title: name ? `Plan: ${name}` : "Review the plan",
			detail: [{ type: "text", text: body }],
			options: [
				{ optionId: ACCEPT_PLAN_OPTION, label: "Accept", kind: "allow_once" },
				{ optionId: REJECT_PLAN_OPTION, label: "Reject", kind: "reject_once" },
			],
		},
		outcome: (decision) => {
			if (decision.type === "cancel") return { outcome: "cancelled" };
			const accepted =
				decision.type === "accept" ||
				decision.type === "accept_for_session" ||
				(decision.type === "option" &&
					decision.optionId === ACCEPT_PLAN_OPTION);
			return accepted ? { outcome: "accepted" } : { outcome: "rejected" };
		},
	};
}
