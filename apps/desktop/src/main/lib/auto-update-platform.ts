const AUTO_UPDATE_PLATFORMS: readonly NodeJS.Platform[] = [
	"darwin",
	"linux",
	"win32",
];

export function isAutoUpdatePlatform(platform: NodeJS.Platform): boolean {
	return AUTO_UPDATE_PLATFORMS.includes(platform);
}
