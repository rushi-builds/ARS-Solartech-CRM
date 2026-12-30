/**
 * Small pure helpers shared across the Worker: bounded strings, department
 * name folding, numbers and real-calendar dates.
 *
 * Extracted from worker.ts verbatim (split slice 2, with settings.ts):
 * these four sit under almost every route and sanitizer, so they
 * moved first and the entry file imports them back.
 */
import { foldDept, validDate } from './plan';

export const str = (v: unknown, max = 500): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
};

export const deptName = (v: unknown): string | null => {
  const s = str(v, 60);
  if (!s) return null;
  // Note: "Super Admin" is a real department here - it is the tick that opens
  // Access control for one floor - so it is not refused at this level. The
  // pickers never offer it, and granting it still asks for a password.
  return /^[A-Za-z0-9][A-Za-z0-9 &/._()+-]{0,59}$/.test(s) ? foldDept(s) : null;
};

export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Real calendar day only (2026-02-31 and 2026-13-01 are rejected here, not by
// a loose regex), so a mistyped stage date can never reach the planner.
export const date = (v: unknown): string | null => {
  const s = str(v, 10);
  return s ? validDate(s) : null;
};

// ------------------------------------------------------- appended from worker.ts (split slice 9)
export const nowISO = (): string => new Date().toISOString();

