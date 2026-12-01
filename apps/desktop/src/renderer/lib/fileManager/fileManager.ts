import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { PLATFORM } from "renderer/hotkeys/registry";
import type { Platform } from "renderer/hotkeys/types";

export interface FileManagerMessages {
	name: MessageDescriptor;
	openIn: MessageDescriptor;
	revealIn: MessageDescriptor;
	revealFailed: MessageDescriptor;
	/** Takes a `reason` value. */
	revealFailedWithReason: MessageDescriptor;
	/** Takes a `reason` value. */
	openFailedWithReason: MessageDescriptor;
	remotePathUnsupported: MessageDescriptor;
	folderLinksDescription: MessageDescriptor;
}

const FILE_MANAGER_MESSAGES: Record<Platform, FileManagerMessages> = {
	mac: {
		name: msg({ message: "Finder" }),
		openIn: msg({ message: "Open in Finder" }),
		revealIn: msg({ message: "Reveal in Finder" }),
		revealFailed: msg({ message: "Failed to reveal in Finder" }),
		revealFailedWithReason: msg({
			message: "Failed to reveal in Finder: {reason}",
		}),
		openFailedWithReason: msg({
			message: "Failed to open in Finder: {reason}",
		}),
		remotePathUnsupported: msg({
			message: "Can't open remote workspace paths in Finder",
		}),
		folderLinksDescription: msg({
			message:
				"Applies to folder paths in terminal output and chat messages. Folders can't open in the file viewer, so clicks reveal in the sidebar, open the external editor, or open Finder.",
		}),
	},
	windows: {
		name: msg({ message: "File Explorer" }),
		openIn: msg({ message: "Open in File Explorer" }),
		revealIn: msg({ message: "Reveal in File Explorer" }),
		revealFailed: msg({ message: "Failed to reveal in File Explorer" }),
		revealFailedWithReason: msg({
			message: "Failed to reveal in File Explorer: {reason}",
		}),
		openFailedWithReason: msg({
			message: "Failed to open in File Explorer: {reason}",
		}),
		remotePathUnsupported: msg({
			message: "Can't open remote workspace paths in File Explorer",
		}),
		folderLinksDescription: msg({
			message:
				"Applies to folder paths in terminal output and chat messages. Folders can't open in the file viewer, so clicks reveal in the sidebar, open the external editor, or open File Explorer.",
		}),
	},
	linux: {
		name: msg({ message: "Files" }),
		openIn: msg({ message: "Open in Files" }),
		revealIn: msg({ message: "Show in Files" }),
		revealFailed: msg({ message: "Failed to show in Files" }),
		revealFailedWithReason: msg({
			message: "Failed to show in Files: {reason}",
		}),
		openFailedWithReason: msg({
			message: "Failed to open in Files: {reason}",
		}),
		remotePathUnsupported: msg({
			message: "Can't open remote workspace paths in Files",
		}),
		folderLinksDescription: msg({
			message:
				"Applies to folder paths in terminal output and chat messages. Folders can't open in the file viewer, so clicks reveal in the sidebar, open the external editor, or open the file manager.",
		}),
	},
};

export function getFileManagerMessages(
	platform: Platform = PLATFORM,
): FileManagerMessages {
	return FILE_MANAGER_MESSAGES[platform];
}
