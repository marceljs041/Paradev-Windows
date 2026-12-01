import { describe, expect, it } from "bun:test";
import { windowsSigningOptions } from "./windows-signing";

const azureEnv = {
	AZURE_TENANT_ID: "tenant",
	AZURE_CLIENT_ID: "client",
	AZURE_CLIENT_SECRET: "secret",
	AZURE_TRUSTED_SIGNING_ENDPOINT: "https://eus.codesigning.azure.net",
	AZURE_TRUSTED_SIGNING_ACCOUNT: "account",
	AZURE_TRUSTED_SIGNING_CERT_PROFILE: "profile",
	WIN_PUBLISHER_NAME: "Superset Inc.",
};

describe("windowsSigningOptions", () => {
	it("signs with Azure Trusted Signing when every variable is set", () => {
		expect(windowsSigningOptions(azureEnv)).toEqual({
			azureSignOptions: {
				publisherName: "Superset Inc.",
				endpoint: "https://eus.codesigning.azure.net",
				codeSigningAccountName: "account",
				certificateProfileName: "profile",
			},
		});
	});

	it("adds nothing when a variable is missing, so unsigned builds still work", () => {
		expect(
			windowsSigningOptions({ ...azureEnv, AZURE_CLIENT_SECRET: undefined }),
		).toEqual({});
		expect(windowsSigningOptions({})).toEqual({});
	});
});
