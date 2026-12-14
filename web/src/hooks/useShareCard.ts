import { useState } from "react";
import {
  bookmarkToSharePayload,
  itemToSharePayload,
  type BookmarkRecord,
  type SharePayload,
} from "../lib/api";
import type { VisibleBoard } from "./useBoards";

type Selection = { items: SharePayload[]; index: number };

export function useShareCard(
  boards: VisibleBoard[],
  singleColumn: boolean,
  bookmarks: BookmarkRecord[] | null,
) {
  const [sharing, setSharing] = useState<Selection | null>(null);

  function openShareCard(target: SharePayload) {
    // Freeze the filtered order on open so resizing cannot move the selection.
    const items = bookmarks
      ? bookmarks.map(bookmarkToSharePayload)
      : boards.flatMap(({ panel, boardDate, items }) => {
          if (singleColumn && panel.source !== target.source) return [];
          return items.map((item) => itemToSharePayload(item, panel.period, boardDate));
        });
    const index = items.findIndex(
      (item) => item.source === target.source && item.itemKey === target.itemKey,
    );
    setSharing(index < 0 ? { items: [target], index: 0 } : { items, index });
  }

  return { sharing, openShareCard, closeShareCard: () => setSharing(null) };
}
