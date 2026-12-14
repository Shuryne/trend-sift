// Keep the reference numbers stable across the picker, preferences and exports.
function series<T>(length: number, make: (i: number) => T) {
  return Array.from({ length }, (_, i) => make(i));
}

const ribbon = (
  <svg className="cs-ribbon" aria-hidden="true" viewBox="0 0 30 50">
    <path fill="#d97757" d="M0 0h30v49l-15-7-15 7z" />
    <path fill="#fff" d="M20 20q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7" />
  </svg>
);

const sunset = (
  <svg aria-hidden="true" className="cs-sun" viewBox="0 0 180 180">
    <circle fill="currentColor" cx="162" cy="14" r="69" />
    {series(9, (i) => (
      <circle
        key={i}
        cx="162"
        cy="14"
        r={76 + i * 8}
        fill="none"
        stroke="currentColor"
        strokeWidth={4 - i * 0.38}
      />
    ))}
  </svg>
);

const hills = (
  <svg className="cs-hills" viewBox="0 0 660 112" aria-hidden="true">
    <circle cx="530" cy="54" r="24" fill="#d47c58" />
    {series(3, (i) => {
      const ridge = series(221, (j) => {
        const x = j * 3;
        const y = Math.round(
          67 +
            18 * i +
            Math.sin(x / 72 + i * 1.5) * 15 +
            Math.sin(x / 29 + i * 0.3) * 5 +
            Math.sin(x / 103) * 12 +
            Math.sin(x * 0.71 + i) * 1.1,
        );
        return `${j ? "L" : "M"}${x} ${y}`;
      }).join("");
      return (
        <g key={i}>
          <path d={ridge + "V125H0Z"} fill="var(--paper)" />
          <g
            stroke="currentColor"
            strokeWidth=".85"
            fill="none"
            opacity={0.34 + i * 0.22}
          >
            {series(25, (j) => (
              <path key={j} transform={`translate(0 ${j * 3})`} d={ridge} />
            ))}
          </g>
        </g>
      );
    })}
  </svg>
);

const spine = (
  <span className="cs-spine" aria-hidden="true">
    <svg
      viewBox="0 0 160 480"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      {series(38, (i) => (
        <ellipse
          key={i}
          cx="80"
          cy={93 + i * 8}
          rx="112"
          ry="43"
          transform={`rotate(${i * 3 - 56} 80 ${93 + i * 8})`}
        />
      ))}
    </svg>
  </span>
);

const orbit = (
  <svg className="cs-cosmos" viewBox="0 0 300 158" aria-hidden="true">
    {series(49, (i) => (
      <circle
        key={i}
        cx={(i * 37) % 297}
        cy={(i * i * 71) % 143}
        r={(i % 3) * 0.33 + 0.62}
        fill="var(--star)"
      />
    ))}
    <g fill="none" stroke="var(--planet)" transform="rotate(-20 170 70)">
      {series(4, (i) => (
        <ellipse
          key={i}
          cx="165"
          cy="72"
          rx={70 + i * 27}
          ry={16 + i * 6}
          opacity={1 - i * 0.21}
        />
      ))}
      <circle cx="170" cy="72" r="43" fill="var(--moon)" stroke="none" />
      <path
        d="M138 42a43 43 0 0 1 61 62q-70 -8 -61 -62"
        fill="var(--planet)"
        stroke="none"
      />
      <path d="M95 72a70 16 0 0 0 140 0" stroke="var(--moon)" strokeWidth="2" />
      <circle cx="41" cy="72" r="8" fill="var(--moon)" stroke="none" />
    </g>
  </svg>
);

const sky = (
  <svg
    className="cs-sky"
    aria-hidden="true"
    viewBox="0 0 144 28"
    shapeRendering="crispEdges"
  >
    <rect width="144" height="28" fill="var(--sky)" />
    <path
      d="M13 11h6v-2h3V7h9v2h4v2h5v2H13zM60 5h9V3h6v2h5v1H60zM116 10h6V8h6v2h6v1h-18z"
      fill="var(--cloud)"
    />
    <path
      d="M93 5h7v2h2v2h2v7h-2v2h-2v2h-7v-2h-2v-2h-2V9h2V7h2z"
      fill="var(--sun)"
    />
    {["far", "near", "front"].map((tone, k) => {
      const ridge = series(72, (i) => {
        const y = Math.round(
          14 +
            k * 5 +
            Math.sin(i * 0.27 + k * 0.8) * (5 - k) +
            Math.cos(i * 0.72 + k) * (2 - k * 0.6) +
            Math.sin(i * 7.5) / 2,
        );
        return `V${y}h2`;
      }).join("");
      return (
        <path key={tone} d={`M0 28${ridge}V28Z`} fill={`var(--${tone})`} />
      );
    })}
    {series(11, (i) => (
      <path
        key={i}
        transform={`translate(${i < 5 ? 2 + i * 5 : 95 + i * 4} ${(i % 4) * 2 + 13})`}
        fill="var(--front)"
        d="M2 0h1v3h1v3h1v3H3v7H2V9H0V6h1V3h1z"
      />
    ))}
  </svg>
);

export const collage = (
  <svg className="cs-collage" aria-hidden="true" viewBox="0 0 192 72">
    <path fill="#214ca2" d="M0 72A72 72 0 0 1 72 0v72Z" />
    <circle cx="108" cy="36" r="36" fill="#dc5839" />
    <path fill="#e8ab2b" d="M144 0h48l-48 72Z" />
    <path fill="var(--ink)" d="M192 72h-48l48-72Z" />
  </svg>
);

const binder = (
  <span className="cs-binder" aria-hidden="true">
    {series(12, (i) => (
      <i key={i} />
    ))}
  </span>
);
export const seal = (
  <span className="cs-stamp" aria-hidden="true">
    趋<br />势
  </span>
);
export const terminal = (
  <>
    <i />
    <i />
    <i />
  </>
);

export const cardStyles = [
  { id: 1, name: "书签原版", art: ribbon },
  { id: 2, name: "日落海报", art: sunset },
  { id: 3, name: "山水版画", art: hills },
  { id: 4, name: "晨报头条", art: null },
  { id: 7, name: "日期票根", art: null },
  { id: 8, name: "几何书脊", art: spine },
  { id: 10, name: "终端简报", art: null },
  { id: 12, name: "星轨夜读", art: orbit },
  { id: 13, name: "朱印小笺", art: null },
  { id: 14, name: "柔光光谱", art: null },
  { id: 15, name: "横线笔记", art: binder },
  { id: 16, name: "双色专栏", art: null },
  { id: 18, name: "像素远山", art: sky },
  { id: 19, name: "包豪斯拼贴", art: null },
  { id: 20, name: "日历摘录", art: null },
] as const;
export type CardStyle = (typeof cardStyles)[number];
