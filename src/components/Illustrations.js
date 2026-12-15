import React from 'react';

// Hand-drawn product illustrations. They take every colour from the theme
// tokens (--hue-*, --app-*), so light and dark mode both work without
// separate artwork. All are decorative: aria-hidden.

const svgProps = { 'aria-hidden': true, focusable: 'false', xmlns: 'http://www.w3.org/2000/svg' };

// A collaborator's cursor with a name tag, like in a multiplayer canvas.
const Cursor = ({ x, y, hue, label, flip = false }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M0 0 L0 17 L4.6 12.6 L8 20 L11 18.6 L7.7 11.4 L14 11.4 Z" fill={hue} stroke="var(--app-surface)" strokeWidth="1.6" strokeLinejoin="round" />
    <g transform={`translate(${flip ? -8 - label.length * 6.6 : 12} 20)`}>
      <rect width={label.length * 6.6 + 14} height="20" rx="6" fill={hue} />
      <text x="7" y="14" fontFamily="var(--app-font-sans)" fontSize="11" fontWeight="600" fill="#fff">{label}</text>
    </g>
  </g>
);

const CodeLines = ({ x, y, rows }) => (
  <g transform={`translate(${x} ${y})`}>
    {rows.map(([indent, width, hue], index) => (
      <rect key={index} x={indent * 12} y={index * 14} width={width} height="6" rx="3" fill={hue} />
    ))}
  </g>
);

// Dashboard hero: an editor and a live preview, with two collaborators at work.
export const HeroArt = ({ className }) => (
  <svg {...svgProps} className={className} viewBox="0 0 420 240" fill="none">
    {/* dotted canvas */}
    <defs>
      <pattern id="heroDots" width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="1.2" fill="var(--app-text)" opacity="0.12" />
      </pattern>
      <filter id="heroShadow" x="-20%" y="-20%" width="140%" height="160%">
        <feDropShadow dx="0" dy="8" stdDeviation="10" floodColor="#000" floodOpacity="0.14" />
      </filter>
    </defs>
    <rect x="10" y="12" width="400" height="216" rx="24" fill="url(#heroDots)" />

    {/* blob accents */}
    <circle cx="352" cy="44" r="30" fill="var(--hue-yellow-soft)" />
    <rect x="22" y="168" width="52" height="52" rx="14" fill="var(--hue-pink-soft)" transform="rotate(-12 48 194)" />

    {/* editor window */}
    <g filter="url(#heroShadow)" transform="rotate(-3 150 120)">
      <rect x="40" y="40" width="210" height="150" rx="14" fill="var(--app-surface)" />
      <rect x="40" y="40" width="210" height="28" rx="14" fill="var(--app-surface-muted)" />
      <rect x="40" y="54" width="210" height="14" fill="var(--app-surface-muted)" />
      <circle cx="56" cy="54" r="4" fill="var(--hue-red)" />
      <circle cx="69" cy="54" r="4" fill="var(--hue-yellow)" />
      <circle cx="82" cy="54" r="4" fill="var(--hue-green)" />
      <rect x="100" y="50" width="56" height="8" rx="4" fill="var(--app-border-strong)" />
      <CodeLines
        x={58}
        y={82}
        rows={[
          [0, 46, 'var(--hue-purple)'],
          [1, 92, 'var(--hue-blue)'],
          [2, 64, 'var(--hue-green)'],
          [2, 108, 'var(--hue-orange)'],
          [1, 52, 'var(--hue-pink)'],
          [0, 30, 'var(--hue-purple)'],
          [1, 76, 'var(--hue-teal)'],
        ]}
      />
      {/* selection highlight */}
      <rect x="80" y="122" width="116" height="16" rx="3" fill="var(--hue-blue)" opacity="0.14" />
      <rect x="195" y="120" width="2" height="20" rx="1" fill="var(--hue-pink)" />
    </g>

    {/* preview card */}
    <g filter="url(#heroShadow)" transform="rotate(4 320 140)">
      <rect x="250" y="78" width="140" height="124" rx="14" fill="var(--app-surface)" />
      <rect x="262" y="90" width="116" height="52" rx="9" fill="var(--hue-purple-soft)" />
      <circle cx="290" cy="116" r="13" fill="var(--hue-purple)" />
      <path d="M312 128 L330 104 L350 128 Z" fill="var(--hue-pink)" opacity="0.9" />
      <rect x="262" y="152" width="78" height="8" rx="4" fill="var(--app-text)" opacity="0.75" />
      <rect x="262" y="166" width="56" height="6" rx="3" fill="var(--app-border-strong)" />
      <rect x="326" y="180" width="52" height="14" rx="7" fill="var(--hue-blue)" />
    </g>

    {/* sync spark */}
    <g transform="translate(244 56)">
      <circle r="13" fill="var(--hue-green)" />
      <path d="M-5 0.5 L-1.4 4 L5 -3.6" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </g>

    <Cursor x={196} y={150} hue="var(--hue-pink)" label="Maya" />
    <Cursor x={334} y={176} hue="var(--hue-blue)" label="you" flip />
  </svg>
);

// Room card thumbnail: a tiny editor + preview scene tinted by room type.
export const RoomThumbArt = ({ className }) => (
  <svg {...svgProps} className={className} viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" fill="none">
    <rect x="34" y="34" width="150" height="122" rx="10" fill="var(--app-surface)" opacity="0.96" />
    <rect x="34" y="34" width="150" height="20" rx="10" fill="var(--thumb-hue)" opacity="0.16" />
    <circle cx="46" cy="44" r="3" fill="var(--thumb-hue)" />
    <circle cx="56" cy="44" r="3" fill="var(--thumb-hue)" opacity="0.55" />
    <circle cx="66" cy="44" r="3" fill="var(--thumb-hue)" opacity="0.3" />
    <CodeLines
      x={48}
      y={66}
      rows={[
        [0, 40, 'var(--thumb-hue)'],
        [1, 74, 'var(--app-border-strong)'],
        [1, 52, 'var(--thumb-hue)'],
        [2, 60, 'var(--app-border-strong)'],
        [1, 34, 'var(--app-border-strong)'],
        [0, 22, 'var(--thumb-hue)'],
      ]}
    />
    <g transform="rotate(5 236 110)">
      <rect x="176" y="58" width="112" height="96" rx="10" fill="var(--app-surface)" />
      <rect x="186" y="68" width="92" height="40" rx="7" fill="var(--thumb-hue)" opacity="0.22" />
      <circle cx="206" cy="88" r="9" fill="var(--thumb-hue)" />
      <rect x="186" y="116" width="58" height="6" rx="3" fill="var(--app-text)" opacity="0.6" />
      <rect x="186" y="128" width="40" height="5" rx="2.5" fill="var(--app-border-strong)" />
      <rect x="244" y="134" width="34" height="11" rx="5.5" fill="var(--thumb-hue)" />
    </g>
  </svg>
);

// Empty dashboard: an open folder with a sparkle, waiting for a first room.
export const EmptyRoomsArt = ({ className }) => (
  <svg {...svgProps} className={className} viewBox="0 0 220 150" fill="none">
    <ellipse cx="110" cy="134" rx="72" ry="8" fill="var(--app-text)" opacity="0.06" />
    <path d="M44 46 a10 10 0 0 1 10 -10 h36 l12 12 h64 a10 10 0 0 1 10 10 v66 a10 10 0 0 1 -10 10 h-112 a10 10 0 0 1 -10 -10 z" fill="var(--hue-blue-soft)" />
    <rect x="62" y="56" width="74" height="54" rx="8" fill="var(--app-surface)" transform="rotate(-8 99 83)" />
    <rect x="84" y="50" width="74" height="54" rx="8" fill="var(--app-surface)" transform="rotate(6 121 77)" />
    <rect x="94" y="62" width="36" height="6" rx="3" fill="var(--hue-purple)" transform="rotate(6 121 77)" />
    <rect x="98" y="74" width="48" height="6" rx="3" fill="var(--hue-orange)" transform="rotate(6 121 77)" />
    <rect x="98" y="86" width="28" height="6" rx="3" fill="var(--hue-green)" transform="rotate(6 121 77)" />
    <path d="M40 78 h140 l-8 46 a10 10 0 0 1 -10 8 h-104 a10 10 0 0 1 -10 -8 z" fill="var(--hue-blue)" />
    <path d="M182 22 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 l10 -4 z" fill="var(--hue-yellow)" />
    <circle cx="30" cy="40" r="4" fill="var(--hue-pink)" />
    <circle cx="196" cy="70" r="3" fill="var(--hue-purple)" />
  </svg>
);

// Waiting screen: you and the room, joined by a dotted line.
export const WaitingArt = ({ className, waiting }) => (
  <svg {...svgProps} className={className} viewBox="0 0 240 110" fill="none">
    <path d="M70 55 C 100 20, 140 20, 170 55" stroke="var(--app-border-strong)" strokeWidth="2.5" strokeDasharray="2 7" strokeLinecap="round" />
    <circle cx="48" cy="58" r="30" fill="var(--hue-purple-soft)" />
    <circle cx="48" cy="50" r="10" fill="var(--hue-purple)" />
    <path d="M30 76 a18 14 0 0 1 36 0" fill="var(--hue-purple)" />
    <rect x="160" y="30" width="62" height="54" rx="12" fill="var(--hue-blue-soft)" />
    <rect x="170" y="42" width="26" height="5" rx="2.5" fill="var(--hue-blue)" />
    <rect x="176" y="53" width="36" height="5" rx="2.5" fill="var(--hue-blue)" opacity="0.6" />
    <rect x="176" y="64" width="22" height="5" rx="2.5" fill="var(--hue-blue)" opacity="0.4" />
    <g transform="translate(120 28)" className={waiting ? 'waitingPulse' : 'waitingSpin'}>
      <circle r="14" fill="var(--app-surface)" stroke="var(--app-border)" />
      {waiting ? (
        <path d="M-4 -5 h8 M-4 5 h8 M-3 -5 c0 4 6 6 6 10 M3 -5 c0 4 -6 6 -6 10" stroke="var(--hue-orange)" strokeWidth="2" strokeLinecap="round" />
      ) : (
        <path d="M0 -7 A7 7 0 1 1 -7 0" stroke="var(--hue-blue)" strokeWidth="2.6" strokeLinecap="round" />
      )}
    </g>
  </svg>
);
