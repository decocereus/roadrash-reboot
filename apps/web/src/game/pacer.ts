export interface Pacer {
  readonly due: (now: number, refresh: number, pace: number) => boolean;
}

const ONE_VSYNC_SPREAD = 1.5;

const vsyncsPerFrame = (refresh: number, pace: number): number =>
  refresh > 0 && pace > 0 ? Math.max(1, Math.round(refresh / pace)) : 1;

const vsyncsSpanned = (gap: number, refresh: number): number => {
  if (gap <= 0 || refresh <= 0) {
    return 1;
  }
  const vsync = 1000 / refresh;
  return gap > vsync * ONE_VSYNC_SPREAD ? Math.round(gap / vsync) : 1;
};

export const createPacer = (): Pacer => {
  let last = Number.NaN;
  let waited = 0;
  return {
    due(now, refresh, pace) {
      waited += Number.isNaN(last) ? 1 : vsyncsSpanned(now - last, refresh);
      last = now;
      if (waited < vsyncsPerFrame(refresh, pace)) {
        return false;
      }
      waited = 0;
      return true;
    },
  };
};

const REFRESH_WINDOW_MS = 1000;
const FEWEST_GAPS = 20;
const SAME_RATE_SHARE = 0.03;
const STRAY_SHARE = 0.1;

const agree = (one: number, other: number): boolean =>
  Math.abs(one - other) <= one * SAME_RATE_SHARE;

const keepsTime = (gaps: readonly number[], refresh: number): boolean => {
  if (refresh <= 0) {
    return false;
  }
  let total = 0;
  let vsyncs = 0;
  for (const gap of gaps) {
    total += gap;
    vsyncs += vsyncsSpanned(gap, refresh);
  }
  return agree(total, (vsyncs * 1000) / refresh);
};

const screenRate = (gaps: readonly number[]): number => {
  const sorted = gaps.toSorted((one, other) => one - other);
  const shortest = sorted[Math.floor(sorted.length * STRAY_SHARE)] ?? 0;
  if (shortest <= 0) {
    return 0;
  }
  let count = 0;
  let sum = 0;
  for (const gap of gaps) {
    if (Math.round(gap / shortest) === 1) {
      count += 1;
      sum += gap;
    }
  }
  return sum > 0 ? Math.round((count * 1000) / sum) : 0;
};

const rateOf = (gaps: readonly number[], refresh: number): number | null => {
  if (keepsTime(gaps, refresh)) {
    return refresh;
  }
  const rate = screenRate(gaps);
  return rate > 0 && keepsTime(gaps, rate) ? rate : null;
};

export const createRefreshMeter = (initial: number) => {
  let refresh = initial;
  let start = Number.NaN;
  let last = Number.NaN;
  const gaps: number[] = [];
  let candidate = Number.NaN;

  const settle = (rate: number | null) => {
    const moved = rate !== null && rate !== refresh;
    if (moved && agree(candidate, rate)) {
      refresh = rate;
    }
    candidate = moved ? rate : Number.NaN;
  };

  return (now: number): number => {
    if (Number.isNaN(last)) {
      start = now;
    } else if (now > last) {
      gaps.push(now - last);
    }
    last = now;
    if (now - start < REFRESH_WINDOW_MS) {
      return refresh;
    }
    if (gaps.length >= FEWEST_GAPS) {
      settle(rateOf(gaps, refresh));
    }
    gaps.length = 0;
    start = now;
    return refresh;
  };
};
