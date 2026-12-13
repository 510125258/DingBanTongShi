import { invoke } from '@tauri-apps/api/core';

import {
  loadCloudSession,
  reportClientSession,
  uploadCrashReports,
  type CrashReportSummary,
} from './cloudClient';

const SESSION_ID_KEY = 'dingbantongshi.client.session-id';
const UPLOADED_KEY = 'dingbantongshi.client.crashes-uploaded.v1';

function launchSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_ID_KEY);
    if (existing) {
      return existing;
    }
    const id =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_ID_KEY, id);
    return id;
  } catch {
    return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function uploadedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(UPLOADED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveUploadedIds(ids: Set<string>): void {
  try {
    localStorage.setItem(UPLOADED_KEY, JSON.stringify([...ids].slice(-500)));
  } catch {
    // Best-effort: the server deduplicates crash ids anyway.
  }
}

export async function reportClientLaunch(): Promise<void> {
  const session = loadCloudSession();
  if (!session) {
    return;
  }
  try {
    await reportClientSession(session, launchSessionId());
  } catch {
    // Offline or unapproved device: retry on the next launch.
  }
}

export async function syncCrashReports(): Promise<void> {
  const session = loadCloudSession();
  if (!session) {
    return;
  }
  try {
    const reports = await invoke<CrashReportSummary[]>('list_crash_reports');
    const uploaded = uploadedIds();
    const pending = reports.filter((report) => !uploaded.has(report.id));
    if (pending.length === 0) {
      return;
    }
    await uploadCrashReports(session, pending);
    for (const report of pending) {
      uploaded.add(report.id);
    }
    saveUploadedIds(uploaded);
  } catch {
    // Crash telemetry is best-effort and must never block the app.
  }
}
