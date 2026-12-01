import type { UsageAccount } from "renderer/hooks/host-service/useHostUsageQuota";

export const QUOTA_AGENT_ICON_KEYS: Record<UsageAccount["agent"], string> = {
	claude: "claude",
	codex: "codex",
	grok: "grok",
	agy: "agy",
	cursor: "cursor-agent",
	opencode: "opencode",
};
