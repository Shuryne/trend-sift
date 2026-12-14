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
type PanelState = { board: Board | null; error: string; loading: boolean };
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

function initialStates(useSeed = true): PanelState[] {
  return panels.map(({ key }) => {
    const board = useSeed ? reading?.boards[key] ?? null : null;
    return { board, error: "", loading: !board };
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
    return { board, error: "", loading: false };
  } catch (reason) {
    return {
      board: null,
      error: reason instanceof Error ? reason.message : "读取失败，请重试。",
      loading: false,
    };
  }
}

function useBoardRequests(date: string, retry: number) {
  const [states, setStates] = useState<PanelState[]>(initialStates);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const seed = retry === 0 && reading?.date === date ? reading : null;
    setStates(initialStates(Boolean(seed)));

    async function load(panel: Panel, index: number, day: string) {
      const result = await requestBoard(panel, day, signal);
      if (!signal.aborted) {
        setStates((current) => current.map((old, i) => (i === index ? result : old)));
      }
    }

    if (seed || date) {
      // The edition is known. Render each response as soon as it arrives.
      const day = date || seed?.boards.hn?.date || seed?.boards[seed.period]?.date || "";
      panels.forEach((panel, index) => {
        if (!seed?.boards[panel.key]) void load(panel, index, day);
      });
    } else {
      // Without server data, align the latest issue across sources before displaying it.
      void Promise.all(panels.map((panel) => requestBoard(panel, "", signal))).then((results) => {
        if (signal.aborted) return;
        const latest = results.flatMap(({ board }) => board?.dates ?? []).sort().at(-1);
        setStates(results.map((result, index) => {
          if (!latest || !result.board || result.board.date === latest) return result;
          void load(panels[index], index, latest);
          return { board: null, error: "", loading: true };
        }));
      });
    }
    return () => controller.abort();
  }, [date, retry]);

  return states;
}

export function useBoards(dates: ReadingLocation, retry: number, search: string, sort: string) {
  const states = useBoardRequests(dates.date, retry);
  const availableDates = useMemo(() => {
    const days = states.flatMap(({ board }) => board?.dates ?? []);
    return [...new Set([...(reading?.dates ?? []), ...days])].sort().reverse();
  }, [states]);
  const currentDate =
    dates.date || states.map(({ board }) => board?.date ?? "").sort().at(-1) || "";
  const pageDates =
    dates.period === "daily" && reading && !retry ? reading.dailyDates : availableDates;
  const previousDate = pageDates.find((date) => date < currentDate) || "";
  const nextDate = [...pageDates].reverse().find((date) => date > currentDate) || "";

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
    currentDate,
    previousDate,
    nextDate,
    loading: states.some((state) => state.loading),
  };
}
