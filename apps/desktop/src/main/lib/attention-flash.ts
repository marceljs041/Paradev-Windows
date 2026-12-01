export interface FlashableWindow {
	isDestroyed(): boolean;
	isFocused(): boolean;
	flashFrame(flag: boolean): void;
	once(event: "focus", listener: () => void): unknown;
}

export const ONCE_FLASH_MS = 3000;

/** Windows' counterpart of a Dock bounce: flash the taskbar button. */
export function flashForAttention(
	window: FlashableWindow,
	{
		untilFocused,
		onceDurationMs = ONCE_FLASH_MS,
		schedule = setTimeout,
	}: {
		untilFocused: boolean;
		onceDurationMs?: number;
		schedule?: (callback: () => void, ms: number) => unknown;
	},
): void {
	if (window.isDestroyed() || window.isFocused()) return;
	const stop = () => {
		if (!window.isDestroyed()) window.flashFrame(false);
	};
	window.flashFrame(true);
	window.once("focus", stop);
	if (!untilFocused) schedule(stop, onceDurationMs);
}
