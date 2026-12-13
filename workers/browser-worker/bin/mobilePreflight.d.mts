export interface MobilePreflightCapabilities {
  screenLocked: boolean;
  touchInjection: boolean;
  adbKeyboard: boolean;
  hints: string[];
}

export interface MobilePreflightWorkflow {
  nodes?: Array<{ type?: string; params?: Record<string, unknown> }>;
}

export function mobilePreflight(
  workflow: MobilePreflightWorkflow,
  capabilities: MobilePreflightCapabilities,
): { warnings: string[]; error?: string };
