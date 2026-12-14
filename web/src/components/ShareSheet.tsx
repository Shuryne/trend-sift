import { Github } from "lucide-react";
import type { SharePayload } from "../lib/api";
import { getHostname } from "../lib/share";
import { ItemLink, ItemStats } from "./ItemDetails";
import { collage, seal, terminal, type CardStyle } from "./CardArt";
import "../styles/share-sheet.css";

interface SheetProps {
  data: SharePayload;
  original: boolean;
  design: CardStyle;
}

export default function ShareSheet({ data, original, design }: SheetProps) {
  const github = data.source === "github";
  const { boardDate, description, summaryZh } = data;
  const [year, month, day] = boardDate?.split("-") ?? [];
  const summary = summaryZh || description;
  const date = boardDate && (
    <time dateTime={boardDate}>
      {boardDate}
      {!github && " UTC"}
    </time>
  );
  const source = (
    <span className="cs-source">
      {github ? (
        <Github aria-hidden="true" />
      ) : (
        <span className="cs-y" aria-hidden="true">
          Y
        </span>
      )}
      {github ? "GitHub" : "Hacker News"}
    </span>
  );
  const info = (
    <div className="cs-pair">
      {source}
      {design.id === 13 && seal}
      {date}
    </div>
  );
  const title = (
    <h2>
      <ItemLink url={data.url}>{data.title}</ItemLink>
    </h2>
  );
  const text = (
    <>
      {summary && <p>{summary}</p>}
      {original && summaryZh && description && (
        <p className="cs-description">{description}</p>
      )}
    </>
  );
  const stats = <ItemStats data={data} variant="share" />;
  const host = <span className="cs-host">{getHostname(data.url)}</span>;
  const brand = (
    <span className="cs-mark">
      trend sift<b>.</b>
    </span>
  );
  const footer = (
    <footer>
      <div className="cs-pair">
        {brand}
        {host}
      </div>
    </footer>
  );

  function layout() {
    switch (design.id) {
      case 4:
        return (
          <>
            <div className="cs-mast">Trend Sift</div>
            {info}
            {title}
            {text}
            {stats}
            {host}
          </>
        );
      case 7:
        return (
          <>
            <aside>
              <span>{year}</span>
              {day && (
                <b>
                  {month}
                  <br />
                  {day}
                </b>
              )}
              <div className="cs-bar-code" aria-hidden="true" />
            </aside>
            {source}
            {title}
            {text}
            {stats}
            {footer}
          </>
        );
      case 10:
        return (
          <>
            <div className="cs-win">
              {terminal}
              <span>trend-sift / {github ? "gh" : "hn"}</span>
            </div>
            {title}
            {text}
            {stats}
            <footer>{info}</footer>
            {host}
          </>
        );
      case 16:
        return (
          <>
            <div className="cs-block">
              <div className="cs-pair">
                {brand}
                {date}
              </div>
              {title}
            </div>
            {text}
            <footer>
              <div className="cs-pair">
                {source}
                {stats}
              </div>
            </footer>
          </>
        );
      case 19:
        return (
          <>
            <div className="cs-mast">
              {info}
              {collage}
            </div>
            {title}
            {text}
            {stats}
            {footer}
          </>
        );
      case 20:
        return (
          <>
            <div className="cs-mast">
              {day && <div className="cs-day">{day}</div>}
              <div className="cs-pair">
                {source}
                {boardDate && (
                  <time dateTime={boardDate}>
                    {year}.{month}
                    {!github && " UTC"}
                  </time>
                )}
              </div>
              {stats}
            </div>
            {text}
            {title}
            {footer}
          </>
        );
      default:
        return (
          <>
            {design.art}
            {info}
            {title}
            {text}
            {stats}
            {footer}
          </>
        );
    }
  }
  const serif =
    design.id === 3 || design.id === 4 || (design.id === 1 && !github);
  return (
    <article
      className={`share-sheet cs-v${design.id}${serif ? " cs-serif" : ""}`}
      data-style={design.id}
    >
      {layout()}
    </article>
  );
}
