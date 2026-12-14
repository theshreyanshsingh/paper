/**
 * Custom, flat (no shadow) illustrations for the marketing page. Pure SVG, monochrome neutrals
 * with a single red accent for "recording". Text inherits the page font (Space Grotesk).
 */

type Props = { className?: string };

const T = { fontFamily: 'inherit' } as const;

/** Browser window with a meeting on the left and the Paper panel recording + transcribing on the right. */
export function HeroGraphic({ className, variant = 'full' }: Props & { variant?: 'full' | 'panel' }) {
  const tiles = [
    { x: 40, y: 104, name: 'Maya' },
    { x: 330, y: 104, name: 'Daniel' },
    { x: 40, y: 330, name: 'Priya' },
    { x: 330, y: 330, name: 'You' },
  ];
  const bars = [10, 22, 36, 18, 44, 28, 52, 30, 16, 40, 24, 48, 20, 34, 12, 38, 26, 46, 18, 30, 42, 14, 32, 22];
  const lines = [
    { t: '00:12', w: [210, 150] },
    { t: '00:47', w: [240, 120] },
    { t: '01:31', w: [190, 200] },
    { t: '02:05', w: [230, 90] },
  ];
  return (
    <svg
      // On phones only the Paper panel is shown (cropped viewBox) so the text stays legible.
      viewBox={variant === 'panel' ? '614 78 372 488' : '0 0 1000 580'}
      className={className}
      role="img"
      aria-label="Paper recording a meeting in Chrome and writing the transcript"
      style={T}
    >
      {/* window */}
      <rect x="1" y="1" width="998" height="578" rx="22" className="fill-white stroke-neutral-200" strokeWidth="2" />
      <path d="M1 23a22 22 0 0 1 22-22h954a22 22 0 0 1 22 22v41H1z" className="fill-neutral-50" />
      <line x1="1" y1="64" x2="999" y2="64" className="stroke-neutral-200" strokeWidth="2" />
      {[30, 52, 74].map((cx) => (
        <circle key={cx} cx={cx} cy="32" r="6" className="fill-neutral-300" />
      ))}
      <rect x="104" y="18" width="210" height="30" rx="9" className="fill-white stroke-neutral-200" strokeWidth="1.5" />
      <rect x="118" y="28" width="10" height="10" rx="3" className="fill-neutral-800" />
      <text x="138" y="38" fontSize="13" className="fill-neutral-700">Weekly sync · Meet</text>
      <rect x="330" y="20" width="420" height="26" rx="13" className="fill-white stroke-neutral-200" strokeWidth="1.5" />
      <text x="348" y="37" fontSize="12" className="fill-neutral-400">meet.google.com/abc-defg-hij</text>
      {/* extension toolbar pill */}
      <rect x="820" y="18" width="150" height="30" rx="15" className="fill-white stroke-neutral-800" strokeWidth="1.5" />
      <circle cx="840" cy="33" r="5" className="fill-red-600" />
      <text x="853" y="38" fontSize="13" fontWeight="600" className="fill-neutral-900">Paper · 24:18</text>

      {/* meeting tiles */}
      {tiles.map((tile) => (
        <g key={tile.name}>
          <rect x={tile.x} y={tile.y} width="270" height="206" rx="16" className="fill-neutral-100" />
          <circle cx={tile.x + 135} cy={tile.y + 92} r="34" className="fill-neutral-300" />
          <circle cx={tile.x + 135} cy={tile.y + 82} r="13" className="fill-neutral-100" />
          <path d={`M${tile.x + 111} ${tile.y + 118}a24 20 0 0 1 48 0`} className="fill-neutral-100" />
          <rect x={tile.x + 12} y={tile.y + 172} width={tile.name.length * 9 + 20} height="22" rx="7" className="fill-white" />
          <text x={tile.x + 22} y={tile.y + 188} fontSize="12" className="fill-neutral-700">{tile.name}</text>
        </g>
      ))}

      {/* Paper side panel */}
      <rect x="624" y="88" width="352" height="468" rx="18" className="fill-white stroke-neutral-200" strokeWidth="2" />
      <text x="648" y="124" fontSize="18" fontWeight="700" className="fill-neutral-900">Paper</text>
      <rect x="848" y="104" width="106" height="28" rx="14" className="fill-red-50 stroke-red-200" strokeWidth="1.5" />
      <circle cx="866" cy="118" r="5" className="fill-red-600" />
      <text x="878" y="123" fontSize="12" fontWeight="600" className="fill-red-700">Recording</text>

      {/* waveform */}
      <rect x="648" y="148" width="306" height="84" rx="12" className="fill-neutral-50" />
      {bars.map((h, i) => (
        <rect key={i} x={662 + i * 12.2} y={190 - h / 2} width="6" height={h} rx="3" className={i < 17 ? 'fill-neutral-800' : 'fill-neutral-300'} />
      ))}

      <text x="648" y="266" fontSize="13" fontWeight="600" className="fill-neutral-900">Transcript</text>
      <text x="954" y="266" fontSize="11" textAnchor="end" className="fill-neutral-400">auto-saved</text>
      {lines.map((l, i) => (
        <g key={l.t}>
          <rect x="648" y={284 + i * 62} width="44" height="20" rx="6" className="fill-neutral-100" />
          <text x="656" y={298 + i * 62} fontSize="11" className="fill-neutral-600">{l.t}</text>
          <rect x="704" y={287 + i * 62} width={l.w[0]} height="9" rx="4.5" className="fill-neutral-300" />
          <rect x="704" y={303 + i * 62} width={l.w[1]} height="9" rx="4.5" className="fill-neutral-200" />
        </g>
      ))}
      <rect x="704" y="530" width="2" height="12" className="fill-neutral-800" />
    </svg>
  );
}

/** Ask-the-meeting chat: a question, an answer with timestamp citations, and the input box. */
export function AssistantGraphic({ className }: Props) {
  return (
    <svg viewBox="0 0 640 400" className={className} role="img" aria-label="Asking Paper about a meeting and getting an answer with timestamps" style={T}>
      <rect x="1" y="1" width="638" height="398" rx="20" className="fill-white stroke-neutral-200" strokeWidth="2" />
      <text x="28" y="44" fontSize="15" fontWeight="700" className="fill-neutral-900">Ask about this meeting</text>
      <rect x="470" y="26" width="142" height="26" rx="13" className="fill-neutral-100" />
      <text x="541" y="44" fontSize="11" textAnchor="middle" className="fill-neutral-600">Q3 pricing review</text>
      <line x1="1" y1="70" x2="639" y2="70" className="stroke-neutral-100" strokeWidth="2" />

      {/* user question */}
      <rect x="276" y="92" width="336" height="44" rx="16" className="fill-neutral-900" />
      <text x="296" y="119" fontSize="14" className="fill-white">What did we agree on pricing?</text>

      {/* answer */}
      <circle cx="44" cy="174" r="14" className="fill-neutral-900" />
      <text x="44" y="179" fontSize="13" fontWeight="700" textAnchor="middle" className="fill-white">P</text>
      <rect x="70" y="156" width="452" height="152" rx="16" className="fill-neutral-50 stroke-neutral-200" strokeWidth="1.5" />
      <text x="90" y="184" fontSize="14" fontWeight="600" className="fill-neutral-900">Three decisions were made:</text>
      {[
        ['Keep annual pricing as it is', '12:31'],
        ['Volume discount above 50 seats', '18:05'],
        ['Daniel sends the quote by Friday', '27:40'],
      ].map(([txt, ts], i) => (
        <g key={ts}>
          <circle cx="96" cy={208 + i * 30} r="3" className="fill-neutral-500" />
          <text x="108" y={213 + i * 30} fontSize="13" className="fill-neutral-700">{txt}</text>
          <rect x="420" y={198 + i * 30} width="84" height="22" rx="11" className="fill-white stroke-neutral-300" strokeWidth="1.2" />
          <polygon points={`${432},${204 + i * 30} ${432},${214 + i * 30} ${440},${209 + i * 30}`} className="fill-neutral-700" />
          <text x="448" y={213 + i * 30} fontSize="11" className="fill-neutral-700">{ts}</text>
        </g>
      ))}

      {/* input */}
      <rect x="28" y="330" width="584" height="46" rx="14" className="fill-white stroke-neutral-300" strokeWidth="1.5" />
      <text x="48" y="358" fontSize="13" className="fill-neutral-400">Ask a follow-up…</text>
      <rect x="566" y="338" width="36" height="30" rx="10" className="fill-neutral-900" />
      <path d="M577 353h14m-5-5 5 5-5 5" className="stroke-white" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Workspace switcher + searchable list of meetings. */
export function WorkspaceGraphic({ className }: Props) {
  const spaces = ['Acme · Sales', 'Hiring', 'Product', 'Customer success'];
  const meetings = [
    { t: 'Discovery call · Northwind', d: 'Today · 42 min', ready: true },
    { t: 'Renewal check-in · Globex', d: 'Yesterday · 28 min', ready: true },
    { t: 'Pipeline review', d: 'Mon · 55 min', ready: true },
    { t: 'Demo · Initech', d: 'Processing…', ready: false },
  ];
  return (
    <svg viewBox="0 0 640 400" className={className} role="img" aria-label="Paper workspaces with a searchable list of meetings" style={T}>
      <rect x="1" y="1" width="638" height="398" rx="20" className="fill-white stroke-neutral-200" strokeWidth="2" />
      <path d="M21 1h159v398H21A20 20 0 0 1 1 379V21A20 20 0 0 1 21 1z" className="fill-neutral-50" />
      <line x1="180" y1="1" x2="180" y2="399" className="stroke-neutral-200" strokeWidth="2" />
      <text x="22" y="42" fontSize="15" fontWeight="700" className="fill-neutral-900">Workspaces</text>
      {spaces.map((s, i) => (
        <g key={s}>
          {i === 0 ? <rect x="12" y={60 + i * 40} width="156" height="32" rx="9" className="fill-white stroke-neutral-300" strokeWidth="1.2" /> : null}
          <rect x="24" y={70 + i * 40} width="12" height="12" rx="4" className={i === 0 ? 'fill-neutral-900' : 'fill-neutral-300'} />
          <text x="46" y={81 + i * 40} fontSize="12.5" fontWeight={i === 0 ? 600 : 400} className={i === 0 ? 'fill-neutral-900' : 'fill-neutral-600'}>
            {s}
          </text>
        </g>
      ))}

      {/* search */}
      <rect x="204" y="24" width="412" height="40" rx="12" className="fill-white stroke-neutral-300" strokeWidth="1.5" />
      <circle cx="226" cy="43" r="7" className="stroke-neutral-500" strokeWidth="2" fill="none" />
      <line x1="231" y1="48" x2="236" y2="53" className="stroke-neutral-500" strokeWidth="2" strokeLinecap="round" />
      <text x="246" y="48" fontSize="13" className="fill-neutral-400">Search every meeting… “who owns the rollout?”</text>

      {meetings.map((m, i) => (
        <g key={m.t}>
          <rect x="204" y={84 + i * 74} width="412" height="62" rx="14" className="fill-white stroke-neutral-200" strokeWidth="1.5" />
          <rect x="220" y={98 + i * 74} width="34" height="34" rx="10" className="fill-neutral-100" />
          <path
            d={`M230 ${115 + i * 74}h2m4-6v12m4-8v4m4-10v16m4-10v4`}
            className="stroke-neutral-700"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <text x="268" y={112 + i * 74} fontSize="13.5" fontWeight="600" className="fill-neutral-900">{m.t}</text>
          <text x="268" y={130 + i * 74} fontSize="11.5" className="fill-neutral-500">{m.d}</text>
          <rect x="530" y={104 + i * 74} width="70" height="22" rx="11" className={m.ready ? 'fill-neutral-900' : 'fill-neutral-100'} />
          <text x="565" y={119 + i * 74} fontSize="11" textAnchor="middle" className={m.ready ? 'fill-white' : 'fill-neutral-600'}>
            {m.ready ? 'Ready' : 'Working'}
          </text>
        </g>
      ))}
    </svg>
  );
}
