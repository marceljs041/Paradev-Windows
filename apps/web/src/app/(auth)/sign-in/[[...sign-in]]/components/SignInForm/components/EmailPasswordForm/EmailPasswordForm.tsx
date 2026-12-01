"use client";

import { Trans } from "@lingui/react/macro";
import { authClient } from "@superset/auth/client";
import { Button } from "@superset/ui/button";
import { Input } from "@superset/ui/input";
import { Label } from "@superset/ui/label";
import { type FormEvent, useId, useState } from "react";

/** Email and password sign-in for a self-hosted server, which has no OAuth apps. */
export function EmailPasswordForm({ callbackURL }: { callbackURL: string }) {
	const nameId = useId();
	const emailId = useId();
	const passwordId = useId();
	const [creatingAccount, setCreatingAccount] = useState(false);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);

	async function submit(event: FormEvent) {
		event.preventDefault();
		setSubmitting(true);
		setError(null);
		const result = creatingAccount
			? await authClient.signUp.email({ email, password, name })
			: await authClient.signIn.email({ email, password });
		if (result.error) {
			setError(result.error.message ?? result.error.statusText);
			setSubmitting(false);
			return;
		}
		window.location.href = callbackURL;
	}

	return (
		<form onSubmit={submit} className="grid gap-3">
			{creatingAccount && (
				<div className="grid gap-1.5">
					<Label htmlFor={nameId}>
						<Trans>Your name</Trans>
					</Label>
					<Input
						id={nameId}
						autoComplete="name"
						required
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
				</div>
			)}
			<div className="grid gap-1.5">
				<Label htmlFor={emailId}>
					<Trans>Email</Trans>
				</Label>
				<Input
					id={emailId}
					type="email"
					autoComplete="email"
					required
					value={email}
					onChange={(event) => setEmail(event.target.value)}
				/>
			</div>
			<div className="grid gap-1.5">
				<Label htmlFor={passwordId}>
					<Trans>Password</Trans>
				</Label>
				<Input
					id={passwordId}
					type="password"
					autoComplete={creatingAccount ? "new-password" : "current-password"}
					required
					minLength={8}
					value={password}
					onChange={(event) => setPassword(event.target.value)}
				/>
			</div>
			{error && <p className="text-destructive text-sm">{error}</p>}
			<Button type="submit" disabled={submitting} className="w-full">
				{submitting ? (
					<Trans>Signing in...</Trans>
				) : creatingAccount ? (
					<Trans>Create account</Trans>
				) : (
					<Trans>Sign in</Trans>
				)}
			</Button>
			<Button
				type="button"
				variant="link"
				disabled={submitting}
				onClick={() => {
					setCreatingAccount(!creatingAccount);
					setError(null);
				}}
			>
				{creatingAccount ? (
					<Trans>Sign in</Trans>
				) : (
					<Trans>Create account</Trans>
				)}
			</Button>
		</form>
	);
}
