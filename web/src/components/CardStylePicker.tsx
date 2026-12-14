import { useLayoutEffect, useRef } from "react";
import { Check } from "lucide-react";
import type { SharePayload } from "../lib/api";
import { cardStyles, type CardStyle } from "./CardArt";
import ShareSheet from "./ShareSheet";

interface PickerProps {
  data: SharePayload;
  original: boolean;
  selected: CardStyle;
  onSelect: (design: CardStyle) => void;
}

export function CardStylePicker({
  data,
  original,
  selected,
  onSelect,
}: PickerProps) {
  const grid = useRef<HTMLDivElement>(null);

  // Lay out every sheet at export width first. Scaling only its visual box
  // preserves line breaks, container queries and the height of long stories.
  useLayoutEffect(() => {
    const root = grid.current!;
    const sheets = root.querySelectorAll<HTMLElement>(".style-original");
    const fit = () => {
      const sizes = Array.from(sheets, (sheet) => {
        const frame = sheet.parentElement!;
        const scale = frame.getBoundingClientRect().width / sheet.offsetWidth;
        return {
          frame,
          sheet,
          scale,
          height: Math.ceil((sheet.offsetHeight + 0.5) * scale),
        };
      });
      for (const { frame, sheet, scale, height } of sizes) {
        sheet.style.transform = `scale(${scale})`;
        frame.style.height = `${height}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    sheets.forEach((sheet) => observer.observe(sheet));
    observer.observe(root);
    const active = root.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    active?.focus({ preventScroll: true });
    active?.parentElement?.scrollIntoView({ block: "nearest" });
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className="style-picker"
      ref={grid}
      role="group"
      aria-label="选择卡片样式"
      onKeyDown={(event) => {
        const buttons = Array.from(
          event.currentTarget.querySelectorAll("button"),
        );
        const current = buttons.indexOf(event.target as HTMLButtonElement);
        if (current < 0) return;
        const columns = buttons.filter(
          (button) =>
            button.parentElement?.offsetTop ===
            buttons[0].parentElement?.offsetTop,
        ).length;
        const targets: Record<string, number> = {
          ArrowLeft: current - 1,
          ArrowRight: current + 1,
          ArrowUp: current - columns,
          ArrowDown: current + columns,
          Home: 0,
          End: buttons.length - 1,
        };
        const next = targets[event.key];
        if (next == null) return;
        event.preventDefault();
        buttons[next]?.focus({ preventScroll: true });
        buttons[next]?.parentElement?.scrollIntoView({ block: "nearest" });
      }}
    >
      {cardStyles.map((design) => (
        <div key={design.id} className="style-option">
          <button
            type="button"
            aria-pressed={selected.id === design.id}
            onClick={() => onSelect(design)}
          >
            <span>{String(design.id).padStart(2, "0")}</span>
            {design.name}
            {selected.id === design.id && (
              <Check size={16} aria-hidden="true" />
            )}
          </button>
          <div className="style-preview" aria-hidden="true" inert>
            <div className="style-original">
              <ShareSheet data={data} original={original} design={design} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
