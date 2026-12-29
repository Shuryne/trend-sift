import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const stripSize = 7;
const parseDate = (day: string) => new Date(day + "T00:00:00Z");
const weekDay = (day: string) => weekdays[parseDate(day).getUTCDay()];
const monthNames = [
  "一月",
  "二月",
  "三月",
  "四月",
  "五月",
  "六月",
  "七月",
  "八月",
  "九月",
  "十月",
  "十一月",
  "十二月",
];

export function IssueDate({
  date,
  heading,
}: {
  date: string;
  heading: string;
}) {
  const day = parseDate(date);
  if (Number.isNaN(day.getTime()))
    return <h1 className="issue-fallback">{heading}</h1>;
  return (
    <h1 className="issue-date">
      <span className="sr-only">{heading} </span>
      <time dateTime={date}>
        <span>{date.slice(-2)}</span>
        <span>
          {monthNames[day.getUTCMonth()]}
          <br />
          星期{weekDay(date)}
        </span>
      </time>
    </h1>
  );
}

type Props = {
  value: string;
  dates: string[];
  currentDate: string;
  isRead: (date: string) => boolean;
  onChange: (value: string) => void;
};

function useEditionStrip(dates: string[], currentDate: string) {
  // Pin by date since the newest-first list can grow and may have gaps.
  const [newestVisible, setNewestVisible] = useState("");
  const selected = dates.indexOf(currentDate);
  const pinned = dates.indexOf(newestVisible);
  let start = pinned;
  if (pinned < 0 || selected < pinned - 1 || selected > pinned + stripSize) {
    // Center a direct archive jump, but slide just one slot when paging past an edge.
    start = selected - Math.floor(stripSize / 2);
  } else if (selected === pinned - 1) {
    start--;
  } else if (selected === pinned + stripSize) {
    start++;
  }
  start = Math.max(0, Math.min(start, dates.length - stripSize));
  const newest = dates[start];
  useEffect(() => {
    if (newest) setNewestVisible(newest);
  }, [newest]);
  return dates.slice(start, start + stripSize).reverse();
}

export default function DateSelect({
  value,
  dates,
  currentDate,
  isRead,
  onChange,
}: Props) {
  const today = new Date().toISOString().slice(0, 10);
  const anchor = Number.isNaN(parseDate(currentDate).getTime())
    ? today
    : currentDate;
  const activeMonth = anchor.slice(0, 7);
  const [month, setMonth] = useState(activeMonth);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLElement>(null);
  const calendar = useRef<HTMLDivElement>(null);
  const id = useId();
  const available = new Set(dates);
  const months = Array.from(
    new Set([...dates, anchor].map((d) => d.slice(0, 7))),
  ).sort();
  const years = Array.from(new Set(months.map((d) => d.slice(0, 4))));
  const first = parseDate(month + "-01");
  const offset = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();

  const strip = useEditionStrip(dates, currentDate);
  const previous = months.filter((item) => item < month).at(-1);
  const next = months.find((item) => item > month);

  useEffect(() => setMonth(activeMonth), [activeMonth, currentDate]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    const selected =
      calendar.current?.querySelector<HTMLButtonElement>(
        '.calendar-day[aria-pressed="true"]:enabled',
      ) ??
      calendar.current?.querySelector<HTMLButtonElement>(
        ".calendar-day:enabled, .calendar-latest:enabled",
      );
    selected?.focus({ preventScroll: true });
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function choose(day: string) {
    onChange(day);
    if (open) {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }
  return (
    <aside
      className="archive-calendar"
      aria-label="往期归档"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <h2>
        <a href="/archive">往期归档</a>
      </h2>
      <div className="edition-strip">
        {strip.map((day) => (
          <button
            key={day}
            aria-label={day}
            aria-pressed={day === currentDate}
            onClick={() => choose(day)}
          >
            <span>{weekDay(day)}</span>
            <strong>{Number(day.slice(-2))}</strong>
          </button>
        ))}
        <button
          ref={trigger}
          className="calendar-trigger"
          aria-controls={id}
          aria-expanded={open}
          aria-label="选择归档日期"
          onClick={() => {
            setMonth(activeMonth);
            setOpen(!open);
          }}
        >
          <CalendarDays size={18} aria-hidden="true" />
        </button>
      </div>
      <div
        ref={calendar}
        id={id}
        className={`calendar-month-view${open ? " is-open" : ""}`}
      >
        <div className="calendar-month">
          <div className="calendar-month-selects">
            <select
              aria-label="年份"
              value={month.slice(0, 4)}
              onChange={(event) => {
                const year = event.target.value;
                const matching = months.filter((d) => d.startsWith(year));
                const target = year + month.slice(4);
                setMonth(matching.includes(target) ? target : matching[0]);
              }}
            >
              {years.map((year) => (
                <option key={year} value={year}>
                  {year} 年
                </option>
              ))}
            </select>
            <select
              aria-label="月份"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            >
              {months
                .filter((d) => d.startsWith(month.slice(0, 4)))
                .map((d) => (
                  <option key={d} value={d}>
                    {Number(d.slice(-2))} 月
                  </option>
                ))}
            </select>
          </div>
          <div className="calendar-turn">
            <button
              aria-label="上个月"
              disabled={!previous}
              onClick={() => previous && setMonth(previous)}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              aria-label="下个月"
              disabled={!next}
              onClick={() => next && setMonth(next)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="calendar-grid">
          {[...weekdays.slice(1), "日"].map((day) => (
            <span className="calendar-weekday" key={day}>
              {day}
            </span>
          ))}
          {Array.from(
            { length: Math.ceil((offset + daysInMonth) / 7) * 7 },
            (_, index) => {
              const num = index - offset + 1;
              if (num < 1 || num > daysInMonth) return <span key={index} />;
              const day = `${month}-${String(num).padStart(2, "0")}`;
              const disabled = !available.has(day);
              const unread = !disabled && !isRead(day);
              return (
                <button
                  key={day}
                  className={`calendar-day${unread ? " is-unread" : ""}`}
                  disabled={disabled}
                  aria-label={day + (disabled ? "，无归档" : unread ? "，未读" : "")}
                  aria-pressed={day === currentDate}
                  aria-current={day === today ? "date" : undefined}
                  onClick={() => choose(day)}
                >
                  {num}
                </button>
              );
            },
          )}
        </div>
        <div className="calendar-foot">
          <span>未读归档</span>
          <button
            className="calendar-latest"
            disabled={!dates.length || (!value && month === activeMonth)}
            onClick={() => {
              setMonth(dates[0].slice(0, 7));
              choose("");
            }}
          >
            最近一期
          </button>
        </div>
      </div>
    </aside>
  );
}
