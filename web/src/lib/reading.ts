import type { Board, Period, SharePayload } from "./api";

export type ReadingLocation = { date: string; period: Period };

interface ReadingData extends ReadingLocation {
  boards: Record<string, Board | undefined>;
  dates: string[];
  dailyDates: string[];
  published: string[];
  editions: Record<string, string>;
  heading: string;
  intro: string;
  origin: string;
}

const initial = document.getElementById("reading-data")?.textContent;
export const reading: ReadingData | null = initial ? JSON.parse(initial) : null;

export function readingPath({ date, period }: ReadingLocation): string {
  if (date && period === "daily" && reading?.published.includes(date)) {
    return `/archive/${date}`;
  }
  const params = new URLSearchParams();
  if (period !== "daily") params.set("period", period);
  if (date) params.set("date", date);
  return params.size ? `/?${params}` : "/";
}

export function issueLink(item: SharePayload): string | null {
  if (!reading || !item.boardDate) return null;
  const date =
    item.source === "github"
      ? item.boardDate
      : reading.editions[item.boardDate];
  if (!date) return null;
  return reading.origin + readingPath({ date, period: item.period });
}
