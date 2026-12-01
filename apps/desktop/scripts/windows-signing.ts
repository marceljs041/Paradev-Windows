import type { WindowsConfiguration } from "electron-builder";

const AZURE_SIGNING_ENV = [
	"AZURE_TENANT_ID",
	"AZURE_CLIENT_ID",
	"AZURE_CLIENT_SECRET",
	"AZURE_TRUSTED_SIGNING_ENDPOINT",
	"AZURE_TRUSTED_SIGNING_ACCOUNT",
	"AZURE_TRUSTED_SIGNING_CERT_PROFILE",
	"WIN_PUBLISHER_NAME",
] as const;

/**
 * Azure Trusted Signing when its variables are all set. Otherwise electron-builder
 * signs with WIN_CSC_LINK / CSC_LINK when present and builds unsigned when not.
 */
export function windowsSigningOptions(
	env: Record<string, string | undefined>,
): Pick<WindowsConfiguration, "azureSignOptions"> {
	if (!AZURE_SIGNING_ENV.every((name) => env[name])) return {};
	return {
		azureSignOptions: {
			publisherName: env.WIN_PUBLISHER_NAME as string,
			endpoint: env.AZURE_TRUSTED_SIGNING_ENDPOINT as string,
			codeSigningAccountName: env.AZURE_TRUSTED_SIGNING_ACCOUNT as string,
			certificateProfileName: env.AZURE_TRUSTED_SIGNING_CERT_PROFILE as string,
		},
	};
}
