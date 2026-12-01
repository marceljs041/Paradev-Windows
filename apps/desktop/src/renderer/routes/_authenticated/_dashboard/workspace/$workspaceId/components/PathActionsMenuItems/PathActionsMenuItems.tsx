import { Trans, useLingui } from "@lingui/react/macro";
import { errorMessage } from "@superset/i18n/errors";
import {
	ContextMenuItem,
	ContextMenuSeparator,
} from "@superset/ui/context-menu";
import {
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "@superset/ui/dropdown-menu";
import { toast } from "@superset/ui/sonner";
import { Clipboard, Copy, FolderOpen } from "lucide-react";
import { useCopyToClipboard } from "renderer/hooks/useCopyToClipboard";
import { getFileManagerMessages } from "renderer/lib/fileManager";
import { electronTrpcClient } from "renderer/lib/trpc-client";

interface PathActionsMenuItemsProps {
	absolutePath: string;
	relativePath?: string;
	menuType?: "context" | "dropdown";
}

export function PathActionsMenuItems({
	absolutePath,
	relativePath,
	menuType = "context",
}: PathActionsMenuItemsProps) {
	const { t, i18n } = useLingui();
	const fileManager = getFileManagerMessages();
	const { copyToClipboard } = useCopyToClipboard();

	const handleCopy = (path: string, successMessage: string) => {
		toast.promise(copyToClipboard(path), {
			success: successMessage,
			error: (err: unknown) => {
				const reason = errorMessage(
					err,
					t({
						message: "Unknown error",
					}),
				);
				return t({
					message: `Failed to copy path: ${reason}`,
				});
			},
		});
	};

	const handleRevealInFinder = async () => {
		try {
			await electronTrpcClient.external.openInFinder.mutate(absolutePath);
		} catch (error) {
			const reason = errorMessage(
				error,
				t({
					message: "Unknown error",
				}),
			);
			toast.error(
				i18n._({ ...fileManager.revealFailedWithReason, values: { reason } }),
			);
		}
	};

	if (menuType === "dropdown") {
		return (
			<>
				<DropdownMenuItem onSelect={handleRevealInFinder}>
					<FolderOpen />
					{i18n._(fileManager.revealIn)}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					onSelect={() =>
						handleCopy(
							absolutePath,
							t({
								message: "Path copied",
							}),
						)
					}
				>
					<Clipboard />
					<Trans>Copy Path</Trans>
				</DropdownMenuItem>
				{relativePath && (
					<DropdownMenuItem
						onSelect={() =>
							handleCopy(
								relativePath,
								t({
									message: "Relative path copied",
								}),
							)
						}
					>
						<Copy />
						<Trans>Copy Relative Path</Trans>
					</DropdownMenuItem>
				)}
			</>
		);
	}

	return (
		<>
			<ContextMenuItem onSelect={handleRevealInFinder}>
				<FolderOpen />
				{i18n._(fileManager.revealIn)}
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem
				onSelect={() =>
					handleCopy(
						absolutePath,
						t({
							message: "Path copied",
						}),
					)
				}
			>
				<Clipboard />
				<Trans>Copy Path</Trans>
			</ContextMenuItem>
			{relativePath && (
				<ContextMenuItem
					onSelect={() =>
						handleCopy(
							relativePath,
							t({
								message: "Relative path copied",
							}),
						)
					}
				>
					<Copy />
					<Trans>Copy Relative Path</Trans>
				</ContextMenuItem>
			)}
		</>
	);
}
