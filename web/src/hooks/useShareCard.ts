import { useCallback, useState } from "react";
import {
  bookmarkToSharePayload,
  itemToSharePayload,
  type BookmarkRecord,
  type SharePayload,
} from "../lib/api";
import type { VisibleBoard } from "./useBoards";

type Selection = { items: SharePayload[]; index: number; fromBookmarks: boolean };

export function useShareCard(
  boards: VisibleBoard[],
  singleColumn: boolean,
  bookmarks: BookmarkRecord[] | null,
) {
  const [sharing, setSharing] = useState<Selection | null>(null);

  function openShareCard(target: SharePayload, results?: SharePayload[]) {
    // Freeze the filtered order on open so resizing cannot move the selection.
    const items =
      results ??
      (bookmarks
        ? bookmarks.map(bookmarkToSharePayload)
        : boards.flatMap(({ panel, boardDate, items }) => {
            if (singleColumn && panel.source !== target.source) return [];
            return items.map((item) => itemToSharePayload(item, panel.period, boardDate));
          }));
    const index = items.findIndex(
      (item) => item.source === target.source && item.itemKey === target.itemKey,
    );
    setSharing({
      items: index < 0 ? [target] : items,
      index: Math.max(index, 0),
      fromBookmarks: bookmarks !== null,
    });
  }

  const closeShareCard = useCallback(() => setSharing(null), []);
  return { sharing, openShareCard, closeShareCard };
}
