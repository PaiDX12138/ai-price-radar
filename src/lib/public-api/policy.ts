export const dayMs = 86400000;
const minute = 60000;
const penalties = [60, 300, 900, 3600, 21600, 86400];
type Usage = {
  recent: [number, number][];
  hour: number;
  hourly: number;
  day: number;
  daily: number;
  violations: number[];
  until: number;
};
export type Decision = { remaining: number; reset: number; retry: number; next?: string };

// Pure decision; stores commit the new state and acquire a short lease atomically.
export function decide(raw: string | null, tier: number, now: number): Decision {
  const hour = Math.floor(now / 3600000);
  const day = Math.floor((now + 8 * 3600000) / dayMs);
  const s: Usage = raw ? JSON.parse(raw) : { recent: [], hour, hourly: 0, day, daily: 0, violations: [], until: 0 };
  const deny = (until: number, next?: string) => ({
    remaining: 0,
    reset: Math.ceil(until / 1000),
    retry: Math.max(1, Math.ceil((until - now) / 1000)),
    next,
  });
  if (s.until > now) return deny(s.until);
  if (s.day !== day) {
    s.day = day;
    s.daily = 0;
  }
  if (s.hour !== hour) {
    s.hour = hour;
    s.hourly = 0;
  }
  if (s.daily >= 5000) return deny((day + 1) * dayMs - 8 * 3600000);
  if (s.hourly >= 1000) return deny((hour + 1) * 3600000);
  s.recent = s.recent.filter(([t]) => t > now - minute);
  s.violations = s.violations.filter((t) => t > now - dayMs);
  const group = s.recent.filter(([, n]) => n === tier);
  const burst = s.recent.filter(([t]) => t > now - 10000).length >= 20;
  if (s.recent.length >= 60 || group.length >= tier || burst) {
    const delay =
      burst && !s.violations.length && group.length < tier && s.recent.length < 60
        ? 30
        : penalties[Math.min(s.violations.length, penalties.length - 1)];
    s.violations.push(now);
    s.until = now + delay * 1000;
    return deny(s.until, JSON.stringify(s));
  }
  const second = s.recent.filter(([t]) => t > now - 1000);
  if (second.length >= 5) return deny(second[0][0] + 1000);
  s.recent.push([now, tier]);
  s.hourly++;
  s.daily++;
  const left = tier - group.length - 1;
  const windows = [
    [60 - s.recent.length, s.recent[0][0] + minute],
    [left, (group[0]?.[0] ?? now) + minute],
    [1000 - s.hourly, (hour + 1) * 3600000],
    [5000 - s.daily, (day + 1) * dayMs - 8 * 3600000],
  ].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return { remaining: windows[0][0], reset: Math.ceil(windows[0][1] / 1000), retry: 0, next: JSON.stringify(s) };
}
