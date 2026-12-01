import { useLingui } from "@lingui/react/macro";
import { Button } from "@superset/ui/button";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "@superset/ui/dialog";
import { useState } from "react";
import { CommandTerminal } from "renderer/routes/_authenticated/components/CommandTerminal";

export const WINGET_GIT_INSTALL_COMMAND =
	"winget install --id Git.Git -e --source winget";

interface WingetGitInstallDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Fired when winget exits so the caller can check for Git again. */
	onExit: () => void;
}

export function WingetGitInstallDialog({
	open,
	onOpenChange,
	onExit,
}: WingetGitInstallDialogProps) {
	const { t } = useLingui();
	const [attempt, setAttempt] = useState(0);
	const [exitCode, setExitCode] = useState<number | null | undefined>();

	const finished = exitCode !== undefined;

	return (
		<Dialog open={open} modal onOpenChange={onOpenChange}>
			<DialogContent
				className="gap-3 sm:max-w-[752px]"
				aria-describedby={undefined}
				onInteractOutside={(event) => {
					if (!finished) event.preventDefault();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t`Install Git`}</DialogTitle>
				</DialogHeader>
				{finished && (
					<div className="flex min-h-11 items-center gap-2.5 rounded-md border bg-muted/40 px-3.5 py-1.5 text-sm text-foreground">
						<span className="select-text cursor-text">
							{exitCode === 0
								? t`Git is installed. If Paradev still cannot find it, restart Paradev.`
								: t`Installation didn't complete`}
						</span>
						{exitCode !== 0 && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="ml-auto"
								onClick={() => {
									setExitCode(undefined);
									setAttempt((previous) => previous + 1);
								}}
							>
								{t`Retry`}
							</Button>
						)}
					</div>
				)}
				<div className="h-[240px] w-full overflow-hidden rounded-lg border bg-[#151110] p-3">
					{open && (
						<CommandTerminal
							key={attempt}
							command={WINGET_GIT_INSTALL_COMMAND}
							onExit={(code) => {
								setExitCode(code);
								onExit();
							}}
						/>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}
