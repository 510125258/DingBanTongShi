export function resolveMobileSerial(device?: string, fallback?: string, force?: boolean): string;

export function resolveDefaultMobileDevice(attached?: string[]): {
  serial?: string;
  warning?: string;
  error?: string;
};
