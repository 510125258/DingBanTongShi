export interface AppInfo {
  name: string;
  version: string;
  logDir: string;
  crashDir: string;
}

export type Role = 'admin' | 'member';
