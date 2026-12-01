import { describe, expect, test } from "bun:test";
import { assertSelfHostedSignUpAllowed } from "./self-hosted-sign-up";

const records = (userCount: number, invited: string[] = []) => ({
	userCount: async () => userCount,
	hasPendingInvitation: async (email: string) => invited.includes(email),
});

describe("assertSelfHostedSignUpAllowed", () => {
	test("lets the first account and invited people sign up", async () => {
		await assertSelfHostedSignUpAllowed("owner@example.com", records(0));
		await assertSelfHostedSignUpAllowed(
			"guest@example.com",
			records(1, ["guest@example.com"]),
		);
	});

	test("refuses anyone else once the server has an account", async () => {
		await expect(
			assertSelfHostedSignUpAllowed("stranger@example.com", records(1)),
		).rejects.toThrow("Sign-up on this server is by invitation");
	});
});
