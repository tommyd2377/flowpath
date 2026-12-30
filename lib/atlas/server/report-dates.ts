import { z } from "zod";

const timestamp = z.string().datetime({ offset: true });
// The app and voice service share one edition. Use New York's calendar even
// when the worker runs in UTC, and retain the 24-hour ceiling on fall-back day.
const editionDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
export function withinReportWindow(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !timestamp.safeParse(value).success) return false;
  const age = now - Date.parse(value);
  return age >= 0 && age < REPORT_WINDOW_MS;
}

export function todayReport(value: unknown, now: number): value is string {
  return withinReportWindow(value, now) && editionDate.format(Date.parse(value)) === editionDate.format(now);
}

