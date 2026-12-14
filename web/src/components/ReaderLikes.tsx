import { useState } from "react";
import { createPortal } from "react-dom";
import { LikesContext, useLikes } from "../hooks/useLikes";
import { useToast } from "../hooks/useToast";
import type { LikeTarget } from "../lib/likes";
import { LikeButton } from "./ItemDetails";

// Enhance source-only pages without replacing the server-rendered articles.
function readSlots() {
  const targets: LikeTarget[] = [];
  const buttons = [];
  for (const slot of document.querySelectorAll<HTMLElement>("[data-like-key]")) {
    const { likeSource: source, likeKey: itemKey } = slot.dataset;
    if (!itemKey || (source !== "github" && source !== "hacker-news")) continue;
    targets.push({ source, item_key: itemKey });
    buttons.push(createPortal(<LikeButton source={source} itemKey={itemKey} />, slot, itemKey));
  }
  return { targets, buttons };
}

export default function ReaderLikes() {
  const [{ targets, buttons }] = useState(readSlots);
  const { toast, showToast } = useToast();
  const likes = useLikes(targets, showToast);
  return (
    <LikesContext.Provider value={likes}>
      {buttons}
      {toast && <div className="toast-banner" role="status">{toast}</div>}
    </LikesContext.Provider>
  );
}
