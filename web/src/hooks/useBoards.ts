import { useEffect, useMemo, useState } from "react";
import {
  fetchBoard,
  isGithub,
  type Board,
  type Item,
  type Period,
  type Source,
} from "../lib/api";
import { reading, type ReadingLocation } from "../lib/reading";

type Panel = { key: string; source: Source; period: Period; title: string };
type PanelState = { board: Board | null; error: string; loading: boolean; dates: string[] };
export type VisibleBoard = PanelState & {
  panel: Panel;
  boardDate: string | null;
  items: Item[];
};

const panels: Panel[] = [
  { key: "hn", source: "hacker-news", period: "daily", title: "Hacker News · 日榜" },
  { key: "daily", source: "github", period: "daily", title: "GitHub · 日榜" },
  { key: "weekly", source: "github", period: "weekly", title: "GitHub · 周榜" },
  { key: "monthly", source: "github", period: "monthly", title: "GitHub · 月榜" },
];

function initialStates(useSeed = true, previous: PanelState[] = []): PanelState[] {
  return panels.map(({ key, period }, index) => {
    const board = useSeed ? reading?.boards[key] ?? null : null;
    // Keep the archive navigable while replacing the issue, even after a refresh.
    const dates = board?.dates ?? previous[index]?.dates ?? reading?.periodDates[period] ?? [];
    return { board, dates, error: "", loading: !board };
  });
}

function selectItems(items: Item[], query: string, sort: string) {
  const matches = query
    ? items.filter((item) => {
        const fields = isGithub(item)
          ? [item.summary_zh, item.full_name, item.description, item.language]
          : [item.summary_zh, item.title];
        return fields.join(" ").toLocaleLowerCase().includes(query);
      })
    : items;
  if (sort !== "popular") return matches;
  const score = (item: Item) => (isGithub(item) ? item.stars : item.points) ?? 0;
  return [...matches].sort((a, b) => score(b) - score(a));
}

async function requestBoard(panel: Panel, date: string, signal: AbortSignal): Promise<PanelState> {
  try {
    const board = await fetchBoard(panel.source, panel.period, date, signal);
    return { board, dates: board.dates, error: "", loading: false };
  } catch (reason) {
    return {
      board: null,
      dates: [],
      error: reason instanceof Error ? reason.message : "读取失败，请重试。",
      loading: false,
    };
  }
}

function issueDates(states: PanelState[], period: Period) {
  const days = states.flatMap(({ dates }, index) =>
    panels[index].period === period ? dates : [],
  );
  return [...new Set(days)].sort().reverse();
}

function boardsDay(states: PanelState[], period: Period) {
  return states[panels.findIndex((panel) => panel.key === period)].board?.date;
}

function useBoardRequests({ date, period }: ReadingLocation, retry: number) {
  // Period switches on the same day can reuse all prefetched boards.
  const day = date || (!retry && reading?.periodDates[period][0]) || "";
  const latestPeriod = day ? null : period;
  const [states, setStates] = useState<PanelState[]>(initialStates);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const initialDay = reading?.date || reading?.boards[reading.period]?.date || "";
    const seed =
      !retry && initialDay === day && (day || reading?.period === latestPeriod)
        ? reading
        : null;
    setStates((previous) => initialStates(Boolean(seed), previous));

    async function load(panel: Panel, index: number, day: string) {
      const result = await requestBoard(panel, day, signal);
      if (!signal.aborted) {
        setStates((current) => current.map((old, i) => {
          if (i !== index) return old;
          return result.board ? result : { ...result, dates: old.dates };
        }));
      }
    }

    if (seed || day) {
      // The edition is known. Render each response as soon as it arrives.
      panels.forEach((panel, index) => {
        if (!seed?.boards[panel.key]) void load(panel, index, day);
      });
    } else {
      // Without server data, align the latest issue across sources before displaying it.
      void Promise.all(panels.map((panel) => requestBoard(panel, "", signal))).then((results) => {
        if (signal.aborted) return;
        const latest = issueDates(results, latestPeriod ?? "daily")[0];
        setStates(results.map((result, index) => {
          if (!latest && latestPeriod !== "daily" && panels[index].key === "hn") {
            return { ...result, board: null };
          }
          if (!latest || !result.board || result.board.date === latest) return result;
          void load(panels[index], index, latest);
          return { ...result, board: null, loading: true };
        }));
      });
    }
    return () => controller.abort();
  }, [day, latestPeriod, retry]);

  return states;
}

export function useBoards(dates: ReadingLocation, retry: number, search: string, sort: string) {
  const states = useBoardRequests(dates, retry);
  const availableDates = issueDates(states, dates.period);
  const currentDate = dates.date || boardsDay(states, dates.period) || availableDates[0] || "";
  const previousDate = availableDates.find((date) => date < currentDate) || "";
  const nextDate = [...availableDates].reverse().find((date) => date > currentDate) || "";

  function locationForPeriod(period: Period): ReadingLocation {
    const days = issueDates(states, period);
    return { period, date: dates.date && days.includes(dates.date) ? dates.date : "" };
  }

  const boards = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const visible: VisibleBoard[] = [];
    panels.forEach((panel, index) => {
      if (panel.source === "github" && panel.period !== dates.period) return;
      const state = states[index];
      const { board } = state;
      visible.push({
        ...state,
        panel,
        items: selectItems(board?.items ?? [], query, sort),
        boardDate: board?.content_date || board?.date || dates.date || null,
      });
    });
    return visible;
  }, [states, dates.date, dates.period, search, sort]);

  return {
    boards,
    availableDates,
    locationForPeriod,
    currentDate,
    previousDate,
    nextDate,
    loading: states.some((state) => state.loading),
  };
}
