import { APIError } from "better-auth/api";

export interface SignUpRecords {
	userCount: () => Promise<number>;
	hasPendingInvitation: (email: string) => Promise<boolean>;
}

/**
 * A self-hosted server takes its first account from anyone, then only people
 * an organization has invited, so a server on the internet is not open to all.
 */
export async function assertSelfHostedSignUpAllowed(
	email: string,
	records: SignUpRecords,
): Promise<void> {
	if ((await records.userCount()) === 0) return;
	if (await records.hasPendingInvitation(email)) return;
	throw new APIError("FORBIDDEN", {
		message:
			"Sign-up on this server is by invitation. Ask the server's owner to invite you.",
	});
}
