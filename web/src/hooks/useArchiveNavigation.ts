import { useEffect, useState } from "react";
import { readingPath, type ReadingLocation } from "../lib/reading";

function readLocation(): ReadingLocation {
  const params = new URLSearchParams(window.location.search);
  return {
    period:
      params.get("period") === "weekly"
        ? "weekly"
        : params.get("period") === "monthly"
          ? "monthly"
          : "daily",
    date:
      window.location.pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/)?.[1] ||
      params.get("date") ||
      params.get("hnDate") ||
      params.get("githubDate") ||
      "",
  };
}

export function useArchiveNavigation() {
  const [dates, setDates] = useState(readLocation);

  function navigate(next: ReadingLocation) {
    window.history.pushState(null, "", readingPath(next));
    setDates(next);
  }

  useEffect(() => {
    const onPop = () => setDates(readLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return { dates, navigate };
}
