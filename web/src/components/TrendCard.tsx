import {
  isGithub,
  itemToSharePayload,
  type Item,
  type Period,
  type SharePayload,
} from "../lib/api";
import { ItemLink, ItemActions, ItemStats } from "./ItemDetails";

interface TrendCardProps {
  item: Item;
  featured?: boolean;
  period: Period;
  boardDate: string | null;
  bookmarked: boolean;
  bookmarkBusy?: boolean;
  onToggleBookmark?: (payload: SharePayload) => void;
  onOpenShareCard: (payload: SharePayload) => void;
  onNotify: (message: string) => void;
}

export default function TrendCard({
  item,
  featured = false,
  period,
  boardDate,
  bookmarked,
  bookmarkBusy = false,
  onToggleBookmark,
  onOpenShareCard,
  onNotify,
}: TrendCardProps) {
  const github = isGithub(item);
  const payload = itemToSharePayload(item, period, boardDate);

  const id = `${payload.source}/${payload.itemKey.toLowerCase()}`;
  return (
    <article
      className="trend-card"
      id={id}
      aria-current={location.hash === "#" + id ? "location" : undefined}
      tabIndex={-1}
    >
      <span className="rank">{String(item.rank).padStart(2, "0")}</span>
      <div className="card-body">
        <div
          className={`card-heading ${github ? "repo-heading" : "story-heading"}`}
        >
          <h3>
            <ItemLink url={payload.url}>
              {github ? (
                <>
                  <span className="repo-owner">
                    {item.full_name.split("/")[0]}/
                  </span>
                  {item.full_name.split("/")[1]}
                </>
              ) : (
                payload.title
              )}
            </ItemLink>
          </h3>
          {github && item.is_new && (
            <span
              className="new-marker"
              title="本站首次收录"
              aria-label="本站首次收录"
            >
              NEW
            </span>
          )}
        </div>
        {github && item.description && (!featured || !item.summary_zh) && (
          <p className="original">{item.description}</p>
        )}
        {item.summary_zh ? (
          <p className="summary">{item.summary_zh}</p>
        ) : (
          (!github || !item.description) && (
            <p className="summary untranslated">
              暂无中文摘要，可打开原文阅读。
            </p>
          )
        )}
        <div className="card-meta">
          <div className="board-facts">
            <ItemStats
              data={payload}
              variant="board"
              historyPath={github ? item.history_path : null}
            />
            {github &&
              item.previous_rank &&
              item.previous_rank !== item.rank && (
                <span className="rank-change">
                  较上期{item.previous_rank > item.rank ? "上升" : "下降"}{" "}
                  {Math.abs(item.previous_rank - item.rank)} 位
                </span>
              )}
          </div>
          <ItemActions
            data={payload}
            bookmarked={bookmarked}
            bookmarkBusy={bookmarkBusy}
            onToggleBookmark={onToggleBookmark}
            onOpenShareCard={onOpenShareCard}
            onNotify={onNotify}
          />
        </div>
      </div>
    </article>
  );
}
