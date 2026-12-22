import { cn } from "@racer/ui/utils";
import { useId } from "react";
import type { ComponentProps } from "react";

const TICKS = 48;
const MAJOR_EVERY = 12;
const REDLINE_FROM = 40;
const START_DEGREES = 150;
const SWEEP_DEGREES = 240;
const TICK_INNER = 82;
const TICK_OUTER = 94;
const MAJOR_OUTER = 100;
const LABEL_RADIUS = 70;
const TRACK_RADIUS = 106;
const TRACK_LENGTH = (2 * Math.PI * TRACK_RADIUS * SWEEP_DEGREES) / 360;
const YELLOW = "#fff04a";
const CYAN = "#19e6ff";
const RED = "#ff2e3d";
const INK = "#0a0810";
const PAPER = "#f2efe6";

const onRing = (degrees: number, radius: number) => {
  const angle = (degrees * Math.PI) / 180;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
};

const trackStart = onRing(START_DEGREES, TRACK_RADIUS);
const trackEnd = onRing(START_DEGREES + SWEEP_DEGREES, TRACK_RADIUS);
const track = `M${trackStart.x} ${trackStart.y}A${TRACK_RADIUS} ${TRACK_RADIUS} 0 1 1 ${trackEnd.x} ${trackEnd.y}`;

const DIAL_TICKS = Array.from({ length: TICKS + 1 }, (_, index) => {
  const degrees = START_DEGREES + (SWEEP_DEGREES * index) / TICKS;
  const major = index % MAJOR_EVERY === 0;
  return {
    fraction: index / TICKS,
    index,
    inner: onRing(degrees, TICK_INNER),
    major,
    mark: major ? onRing(degrees, LABEL_RADIUS) : null,
    outer: onRing(degrees, major ? MAJOR_OUTER : TICK_OUTER),
  };
});

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

const ratioOf = (value: number, max: number): number => {
  const cleanValue = finite(value);
  const cleanMax = finite(max);
  return cleanMax > 0 ? Math.min(1, Math.max(0, cleanValue / cleanMax)) : 0;
};

const tickColour = (index: number, lit: boolean): string => {
  if (index >= REDLINE_FROM) {
    return RED;
  }
  return lit ? YELLOW : "#ffffff";
};

const tickOpacity = (index: number, lit: boolean): number => {
  if (lit) {
    return 1;
  }
  return index >= REDLINE_FROM ? 0.6 : 0.3;
};

const Dial = ({
  className,
  value,
  max,
  unit,
  label,
  place,
  field,
  progress,
  gear = 0,
  warning = null,
  ...props
}: Omit<ComponentProps<"svg">, "children"> & {
  readonly value: number;
  readonly max: number;
  readonly unit: string;
  readonly label: string;
  readonly place: string;
  readonly field: number;
  readonly progress: number;
  readonly gear?: number;
  readonly warning?: string | null;
}) => {
  const backingId = useId();
  const safeMax = Math.max(0, finite(max));
  const ratio = ratioOf(value, safeMax);
  const shown = Math.round(Math.max(0, finite(value)));
  return (
    <svg
      data-slot="dial"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={shown}
      viewBox="-112 -112 224 208"
      className={cn("font-display overflow-visible", className)}
      {...props}
    >
      <defs>
        <radialGradient id={backingId}>
          <stop offset="0" stopColor={INK} stopOpacity={0.62} />
          <stop offset="0.72" stopColor={INK} stopOpacity={0.5} />
          <stop offset="1" stopColor={INK} stopOpacity={0} />
        </radialGradient>
      </defs>
      <circle r={112} fill={`url(#${backingId})`} />
      {DIAL_TICKS.map(({ fraction, index, inner, major, mark, outer }) => {
        const lit = fraction <= ratio;
        return (
          <g key={index}>
            <line
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke={tickColour(index, lit)}
              strokeOpacity={tickOpacity(index, lit)}
              strokeWidth={major ? 4 : 2.6}
            />
            {mark !== null && (
              <text
                x={mark.x}
                y={mark.y + 4}
                textAnchor="middle"
                fill="#ffffff"
                fillOpacity={0.75}
                className="text-[12px] font-semibold"
              >
                {Math.round(safeMax * fraction)}
              </text>
            )}
          </g>
        );
      })}
      <path
        d={track}
        fill="none"
        stroke="#ffffff"
        strokeOpacity={0.22}
        strokeWidth={2}
      />
      <path
        d={track}
        data-slot="dial-progress"
        fill="none"
        stroke={CYAN}
        strokeWidth={3}
        strokeDasharray={`${TRACK_LENGTH * ratioOf(progress, 1)} 999`}
      />
      {gear > 0 && (
        <text
          x={0}
          y={-44}
          textAnchor="middle"
          fill={YELLOW}
          stroke={INK}
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
          className="numeric text-[24px] font-extrabold"
        >
          {gear}
        </text>
      )}
      <g transform="skewX(-10)" textAnchor="middle" className="numeric">
        <text x={-3} y={20} fill={CYAN} className="text-[68px] font-extrabold">
          {shown}
        </text>
        <text x={3} y={20} fill={RED} className="text-[68px] font-extrabold">
          {shown}
        </text>
        <text
          x={0}
          y={20}
          fill="#ffffff"
          stroke={INK}
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke"
          className="text-[68px] font-extrabold"
        >
          {shown}
        </text>
      </g>
      <text
        x={0}
        y={38}
        textAnchor="middle"
        fill="#ffffff"
        fillOpacity={0.8}
        className="text-[12px] font-semibold tracking-[2px] uppercase"
      >
        {unit}
      </text>
      {warning !== null && (
        <g aria-hidden="true">
          <rect x={-102} y={66} width={58} height={22} fill={INK} />
          <rect x={-96} y={78} width={4} height={5} fill={RED} />
          <rect
            x={-90}
            y={75}
            width={4}
            height={8}
            fill={PAPER}
            fillOpacity={0.3}
          />
          <rect
            x={-84}
            y={71}
            width={4}
            height={12}
            fill={PAPER}
            fillOpacity={0.3}
          />
          <text
            x={-61}
            y={83}
            textAnchor="middle"
            fill={PAPER}
            className="numeric text-[15px] font-extrabold tracking-[1px] uppercase"
          >
            {warning}
          </text>
        </g>
      )}
      <polygon points="-40,54 40,54 40,78 31,88 -40,88" fill={YELLOW} />
      <text
        x={-11}
        y={82}
        textAnchor="middle"
        fill={INK}
        className="numeric text-[31px] font-extrabold uppercase"
      >
        {place}
      </text>
      <text
        x={24}
        y={81}
        textAnchor="middle"
        fill={INK}
        className="numeric text-[16px] font-semibold"
      >
        /{field}
      </text>
    </svg>
  );
};

export { Dial };
