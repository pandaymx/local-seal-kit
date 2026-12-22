export type CronMode = '5' | '6';

export interface ParsedCronField {
  raw: string;
  any: boolean;
  questionMark: boolean;
  values: Set<number>;
  hasLast: boolean;
  lastOffset: number; // for L-N in day-of-month
  lastWeekday: boolean; // LW
  lastDow: number | null; // e.g., 5L -> last Friday (0=Sun..6=Sat)
  nearestWeekday: number | null; // e.g., 15W
  nthDow: { dow: number; nth: number } | null; // e.g., 5#3
}

export interface ParsedCron {
  mode: CronMode;
  expression: string;
  second: ParsedCronField;
  minute: ParsedCronField;
  hour: ParsedCronField;
  dayOfMonth: ParsedCronField;
  month: ParsedCronField;
  dayOfWeek: ParsedCronField;
}

export interface CronRunOptions {
  mode: CronMode;
  count?: number;
  startDate?: Date;
  timeZone?: string;
}

export interface CronRunEntry {
  iso: string;
  localText: string;
  weekdayZh: string;
  relativeText: string;
  timestamp: number;
}

export interface TimelineSlot {
  index: number;
  label: string;
  hourStart: number;
  hourEnd: number;
  count: number;
  samples: string[];
}

export const CRON_TIMEZONES = [
  { value: 'local', label: '本地系统时区' },
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8 北京)' },
  { value: 'UTC', label: 'UTC (协调世界时)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (UTC+9 东京)' },
  { value: 'Europe/London', label: 'Europe/London (伦敦)' },
  { value: 'America/New_York', label: 'America/New_York (美东)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (美西)' },
];

export const CRON_PRESETS: Array<{ label: string; expr: string; mode: CronMode; tag: string }> = [
  { label: '每 5 分钟执行', expr: '*/5 * * * *', mode: '5', tag: 'Linux' },
  { label: '每天凌晨 2:30 备份', expr: '30 2 * * *', mode: '5', tag: '备份' },
  { label: '工作日 9:00 日报', expr: '0 9 * * 1-5', mode: '5', tag: '办公' },
  { label: '每月 1 号 0 点结算', expr: '0 0 1 * *', mode: '5', tag: '财务' },
  { label: '每 15 秒心跳探测', expr: '*/15 * * * * *', mode: '6', tag: 'Spring' },
  { label: '每月最后一天 23:55', expr: '0 55 23 L * ?', mode: '6', tag: 'Quartz' },
  { label: '每月第 3 个周五 18:00', expr: '0 0 18 ? * 5#3', mode: '6', tag: 'Quartz' },
  { label: '工作日早 9 到晚 6 每小时', expr: '0 0 9-18 ? * MON-FRI', mode: '6', tag: 'Spring' },
];

const MONTH_ALIASES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const DOW_ALIASES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function normalizeAliases(token: string, map?: Record<string, number>, isDow = false): string {
  if (!map) return token;
  let upper = token.toUpperCase();
  for (const [k, v] of Object.entries(map)) {
    upper = upper.replace(new RegExp(`\\b${k}\\b`, 'g'), String(v));
  }
  if (isDow) {
    // Allow 7 as Sunday
    upper = upper.replace(/\b7\b/g, '0');
  }
  return upper;
}

function emptyField(raw: string): ParsedCronField {
  return {
    raw,
    any: false,
    questionMark: false,
    values: new Set<number>(),
    hasLast: false,
    lastOffset: 0,
    lastWeekday: false,
    lastDow: null,
    nearestWeekday: null,
    nthDow: null,
  };
}

function parseField(
  rawInput: string,
  min: number,
  max: number,
  label: string,
  options: { aliases?: Record<string, number>; isDom?: boolean; isDow?: boolean } = {},
): ParsedCronField {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error(`${label}字段不能为空`);
  }
  const normalized = normalizeAliases(trimmed, options.aliases, options.isDow);
  const field = emptyField(trimmed);

  if (normalized === '*') {
    field.any = true;
    for (let i = min; i <= max; i++) field.values.add(i);
    return field;
  }

  if (normalized === '?') {
    if (!options.isDom && !options.isDow) {
      throw new Error(`${label}字段不支持 "?" 通配符，仅日/星期字段可用`);
    }
    field.questionMark = true;
    field.any = true;
    for (let i = min; i <= max; i++) field.values.add(i);
    return field;
  }

  const parts = normalized.split(',');
  for (const part of parts) {
    const p = part.trim();
    if (!p) throw new Error(`${label}字段存在空的逗号分隔项: "${trimmed}"`);

    if (p === '*') {
      field.any = true;
      for (let i = min; i <= max; i++) field.values.add(i);
      continue;
    }

    // Quartz day-of-month specials: L, LW, L-n, nW
    if (options.isDom) {
      if (p === 'L') {
        field.hasLast = true;
        continue;
      }
      if (p === 'LW') {
        field.lastWeekday = true;
        continue;
      }
      const lOffsetMatch = /^L-(\d+)$/.exec(p);
      if (lOffsetMatch) {
        const off = Number(lOffsetMatch[1]);
        if (off < 0 || off > 30) throw new Error(`${label}字段 L-N 偏移量超范围: ${p}`);
        field.hasLast = true;
        field.lastOffset = off;
        continue;
      }
      const wMatch = /^(\d+)W$/.exec(p);
      if (wMatch) {
        const d = Number(wMatch[1]);
        if (d < 1 || d > 31) throw new Error(`${label}字段 W 日期超范围 (1-31): ${p}`);
        field.nearestWeekday = d;
        continue;
      }
    }

    // Quartz day-of-week specials: nL (last weekday), d#n (nth weekday)
    if (options.isDow) {
      const lastDowMatch = /^(\d)L$/.exec(p);
      if (lastDowMatch) {
        const dow = Number(lastDowMatch[1]) % 7;
        if (dow < 0 || dow > 6) throw new Error(`${label}字段星期值无效: ${p}`);
        field.lastDow = dow;
        continue;
      }
      const nthMatch = /^(\d)#(\d)$/.exec(p);
      if (nthMatch) {
        const dow = Number(nthMatch[1]) % 7;
        const nth = Number(nthMatch[2]);
        if (nth < 1 || nth > 5) throw new Error(`${label}字段 #N 序号必须在 1-5 之间: ${p}`);
        field.nthDow = { dow, nth };
        continue;
      }
    }

    // Step syntax: base/step
    const stepSplit = p.split('/');
    if (stepSplit.length > 2) throw new Error(`${label}字段步进语法错误: "${p}"`);
    const base = stepSplit[0];
    const step = stepSplit.length === 2 ? Number(stepSplit[1]) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`${label}字段步进值必须为正整数: "${p}"`);
    }

    let start = min;
    let end = max;

    if (base === '*') {
      start = min;
      end = max;
    } else if (base.includes('-')) {
      const rangeParts = base.split('-');
      if (rangeParts.length !== 2) throw new Error(`${label}字段区间语法错误: "${p}"`);
      start = Number(rangeParts[0]);
      end = Number(rangeParts[1]);
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        throw new Error(`${label}字段区间必须是数字: "${p}"`);
      }
      if (start < min || start > max || end < min || end > max) {
        throw new Error(`${label}字段数值越界 (${min}-${max}): "${p}"`);
      }
      // Handle wrap-around ranges like FRI-MON (5-1)
      if (start > end) {
        for (let v = start; v <= max; v += step) field.values.add(v);
        const rem = (max - start + 1) % step;
        const wrapStart = rem === 0 ? min : min + (step - rem);
        for (let v = wrapStart; v <= end; v += step) field.values.add(v);
        continue;
      }
    } else {
      const single = Number(base);
      if (!Number.isInteger(single)) {
        throw new Error(`${label}字段存在非法值: "${p}"`);
      }
      if (single < min || single > max) {
        throw new Error(`${label}字段数值越界 (${min}-${max}): "${single}"`);
      }
      if (stepSplit.length === 2) {
        start = single;
        end = max;
      } else {
        field.values.add(single);
        continue;
      }
    }

    for (let v = start; v <= end; v += step) {
      field.values.add(v);
    }
  }

  return field;
}

export function parseCron(expression: string, mode: CronMode = '5'): ParsedCron {
  const cleaned = expression.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    throw new Error('请输入 Cron 表达式');
  }
  const tokens = cleaned.split(' ');

  if (mode === '5' && tokens.length !== 5) {
    throw new Error(`5 位 Cron 需要 5 个字段（分 时 日 月 周），当前有 ${tokens.length} 个`);
  }
  if (mode === '6' && tokens.length !== 6) {
    throw new Error(
      `6 位 Spring/Quartz Cron 需要 6 个字段（秒 分 时 日 月 周），当前有 ${tokens.length} 个`,
    );
  }

  if (mode === '5') {
    const fixedSec = emptyField('0');
    fixedSec.values.add(0);
    return {
      mode,
      expression: cleaned,
      second: fixedSec,
      minute: parseField(tokens[0], 0, 59, '分钟'),
      hour: parseField(tokens[1], 0, 23, '小时'),
      dayOfMonth: parseField(tokens[2], 1, 31, '日期', { isDom: true }),
      month: parseField(tokens[3], 1, 12, '月份', { aliases: MONTH_ALIASES }),
      dayOfWeek: parseField(tokens[4], 0, 6, '星期', { aliases: DOW_ALIASES, isDow: true }),
    };
  }

  return {
    mode,
    expression: cleaned,
    second: parseField(tokens[0], 0, 59, '秒'),
    minute: parseField(tokens[1], 0, 59, '分钟'),
    hour: parseField(tokens[2], 0, 23, '小时'),
    dayOfMonth: parseField(tokens[3], 1, 31, '日期', { isDom: true }),
    month: parseField(tokens[4], 1, 12, '月份', { aliases: MONTH_ALIASES }),
    dayOfWeek: parseField(tokens[5], 0, 6, '星期', { aliases: DOW_ALIASES, isDow: true }),
  };
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function dayOfWeekUtc(year: number, month1: number, day: number): number {
  return new Date(Date.UTC(year, month1 - 1, day)).getUTCDay();
}

function isDomMatch(field: ParsedCronField, year: number, month1: number, day: number): boolean {
  const maxDay = daysInMonth(year, month1);
  if (field.values.has(day)) return true;

  if (field.hasLast) {
    const target = Math.max(1, maxDay - field.lastOffset);
    if (day === target) return true;
  }

  if (field.lastWeekday) {
    let target = maxDay;
    const dow = dayOfWeekUtc(year, month1, target);
    if (dow === 6)
      target -= 1; // Sat -> Fri
    else if (dow === 0) target -= 2; // Sun -> Fri
    if (day === target) return true;
  }

  if (field.nearestWeekday !== null) {
    const n = Math.min(field.nearestWeekday, maxDay);
    const dow = dayOfWeekUtc(year, month1, n);
    let target = n;
    if (dow === 6) {
      target = n > 1 ? n - 1 : Math.min(maxDay, n + 2);
    } else if (dow === 0) {
      target = n < maxDay ? n + 1 : Math.max(1, n - 2);
    }
    if (day === target) return true;
  }

  return false;
}

function isDowMatch(field: ParsedCronField, year: number, month1: number, day: number): boolean {
  const dow = dayOfWeekUtc(year, month1, day);
  if (field.values.has(dow)) return true;

  if (field.lastDow !== null && dow === field.lastDow) {
    const maxDay = daysInMonth(year, month1);
    if (day + 7 > maxDay) return true;
  }

  if (field.nthDow !== null && dow === field.nthDow.dow) {
    const occurrence = Math.floor((day - 1) / 7) + 1;
    if (occurrence === field.nthDow.nth) return true;
  }

  return false;
}

function isDayMatch(parsed: ParsedCron, year: number, month1: number, day: number): boolean {
  const dom = parsed.dayOfMonth;
  const dow = parsed.dayOfWeek;
  const domWild = dom.any || dom.questionMark;
  const dowWild = dow.any || dow.questionMark;

  if (domWild && dowWild) return true;
  if (domWild) return isDowMatch(dow, year, month1, day);
  if (dowWild) return isDomMatch(dom, year, month1, day);

  // Standard Cron: if both day-of-month and day-of-week are restricted, match either (OR)
  return isDomMatch(dom, year, month1, day) || isDowMatch(dow, year, month1, day);
}

interface WallParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  weekday: number; // 0=Sun..6=Sat
}

function resolveTimeZone(tz?: string): string | undefined {
  if (!tz || tz === 'local') return undefined;
  return tz;
}

function getWallParts(date: Date, timeZone?: string): WallParts {
  const tz = resolveTimeZone(timeZone);
  if (!tz) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      weekday: date.getDay(),
    };
  }
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const weekday = dayOfWeekUtc(map.year, map.month, map.day);
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
    weekday,
  };
}

function wallPartsToEpoch(p: Omit<WallParts, 'weekday'>, timeZone?: string): number {
  const tz = resolveTimeZone(timeZone);
  if (!tz) {
    return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0).getTime();
  }
  // Iterative offset adjustment (accurate across DST transitions)
  let guess = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  for (let i = 0; i < 3; i++) {
    const actual = getWallParts(new Date(guess), tz);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const targetAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetAsUtc - actualAsUtc;
    guess += diff;
    if (diff === 0) break;
  }
  return guess;
}

function nextInSorted(sorted: number[], current: number): number | null {
  for (const v of sorted) {
    if (v >= current) return v;
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatRelative(targetMs: number, baseMs: number): string {
  const diffSec = Math.round((targetMs - baseMs) / 1000);
  if (diffSec < 60) return `${diffSec} 秒后`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟后`;
  const diffHr = diffSec / 3600;
  if (diffHr < 24) {
    const h = Math.floor(diffHr);
    const m = Math.round((diffHr - h) * 60);
    return m > 0 ? `${h} 小时 ${m} 分钟后` : `${h} 小时后`;
  }
  const days = Math.floor(diffSec / 86400);
  const remH = Math.floor((diffSec % 86400) / 3600);
  return remH > 0 ? `${days} 天 ${remH} 小时后` : `${days} 天后`;
}

export function getNextRuns(expression: string, options: CronRunOptions): CronRunEntry[] {
  const parsed = parseCron(expression, options.mode);
  const count = Math.max(1, Math.min(options.count ?? 10, 50));
  const startDate = options.startDate ?? new Date();
  const baseMs = startDate.getTime();
  const tz = resolveTimeZone(options.timeZone);

  const months = Array.from(parsed.month.values).sort((a, b) => a - b);
  const hours = Array.from(parsed.hour.values).sort((a, b) => a - b);
  const minutes = Array.from(parsed.minute.values).sort((a, b) => a - b);
  const seconds = Array.from(parsed.second.values).sort((a, b) => a - b);

  const start = getWallParts(new Date(baseMs + 1000), tz);
  let year = start.year;
  let month = start.month;
  let day = start.day;
  let hour = start.hour;
  let minute = start.minute;
  let second = start.second;

  const maxYear = start.year + 10;
  const results: CronRunEntry[] = [];
  let iterations = 0;

  while (results.length < count && year <= maxYear && iterations < 50000) {
    iterations++;
    const mNext = nextInSorted(months, month);
    if (mNext === null) {
      year++;
      month = months[0];
      day = 1;
      hour = 0;
      minute = 0;
      second = 0;
      continue;
    }
    if (mNext !== month) {
      month = mNext;
      day = 1;
      hour = 0;
      minute = 0;
      second = 0;
    }

    const maxDay = daysInMonth(year, month);
    if (day > maxDay) {
      month++;
      if (month > 12) {
        month = 1;
        year++;
      }
      day = 1;
      hour = 0;
      minute = 0;
      second = 0;
      continue;
    }

    if (!isDayMatch(parsed, year, month, day)) {
      day++;
      hour = 0;
      minute = 0;
      second = 0;
      continue;
    }

    const hNext = nextInSorted(hours, hour);
    if (hNext === null) {
      day++;
      hour = 0;
      minute = 0;
      second = 0;
      continue;
    }
    if (hNext !== hour) {
      hour = hNext;
      minute = 0;
      second = 0;
    }

    const minNext = nextInSorted(minutes, minute);
    if (minNext === null) {
      hour++;
      if (hour > 23) {
        day++;
        hour = 0;
      }
      minute = 0;
      second = 0;
      continue;
    }
    if (minNext !== minute) {
      minute = minNext;
      second = 0;
    }

    const sNext = nextInSorted(seconds, second);
    if (sNext === null) {
      minute++;
      if (minute > 59) {
        minute = 0;
        hour++;
        if (hour > 23) {
          hour = 0;
          day++;
        }
      }
      second = 0;
      continue;
    }
    second = sNext;

    const epoch = wallPartsToEpoch({ year, month, day, hour, minute, second }, tz);
    if (epoch > baseMs) {
      const dow = dayOfWeekUtc(year, month, day);
      results.push({
        iso: new Date(epoch).toISOString(),
        localText: `${year}-${pad2(month)}-${pad2(day)} ${pad2(hour)}:${pad2(minute)}:${pad2(second)}`,
        weekdayZh: WEEKDAY_ZH[dow],
        relativeText: formatRelative(epoch, baseMs),
        timestamp: epoch,
      });
    }

    // Advance by 1 second
    second++;
    if (second > 59) {
      second = 0;
      minute++;
      if (minute > 59) {
        minute = 0;
        hour++;
        if (hour > 23) {
          hour = 0;
          day++;
        }
      }
    }
  }

  return results;
}

export function get24hTimelineSlots(
  expression: string,
  mode: CronMode,
  startDate = new Date(),
  timeZone?: string,
): TimelineSlot[] {
  const slots: TimelineSlot[] = Array.from({ length: 24 }, (_, h) => ({
    index: h,
    label: `${pad2(h)}:00`,
    hourStart: h,
    hourEnd: h + 1,
    count: 0,
    samples: [],
  }));

  const parsed = parseCron(expression, mode);
  const tz = resolveTimeZone(timeZone);
  const startMs = startDate.getTime();
  const endMs = startMs + 24 * 3600 * 1000;

  // Walk hour by hour over next 24h window to accurately count triggers (capped per hour for display)
  const cursor = new Date(startMs);
  for (let hOffset = 0; hOffset <= 24; hOffset++) {
    const slotDate = new Date(startMs + hOffset * 3600 * 1000);
    const wp = getWallParts(slotDate, tz);
    if (!parsed.month.values.has(wp.month)) continue;
    if (!isDayMatch(parsed, wp.year, wp.month, wp.day)) continue;
    if (!parsed.hour.values.has(wp.hour)) continue;

    let count = 0;
    const samples: string[] = [];
    for (const m of Array.from(parsed.minute.values).sort((a, b) => a - b)) {
      for (const s of Array.from(parsed.second.values).sort((a, b) => a - b)) {
        const ts = wallPartsToEpoch(
          { year: wp.year, month: wp.month, day: wp.day, hour: wp.hour, minute: m, second: s },
          tz,
        );
        if (ts >= startMs && ts < endMs) {
          count++;
          if (samples.length < 4) {
            samples.push(`${pad2(wp.hour)}:${pad2(m)}:${pad2(s)}`);
          }
        }
      }
    }
    const slot = slots[wp.hour];
    slot.count += count;
    for (const sp of samples) {
      if (slot.samples.length < 4 && !slot.samples.includes(sp)) slot.samples.push(sp);
    }
    void cursor;
  }

  return slots;
}

function describeSimpleList(raw: string, unit: string, aliases?: Record<string, string>): string {
  if (raw === '*' || raw === '?') return `每${unit}`;
  const stepMatch = /^\*\/(\d+)$/.exec(raw);
  if (stepMatch) return `每隔 ${stepMatch[1]} ${unit}`;
  const rangeMatch = /^([^-/,]+)-([^-/,]+)$/.exec(raw);
  if (rangeMatch) {
    const a = aliases?.[rangeMatch[1].toUpperCase()] ?? rangeMatch[1];
    const b = aliases?.[rangeMatch[2].toUpperCase()] ?? rangeMatch[2];
    return `${a} 至 ${b} ${unit}`;
  }
  return (
    raw
      .split(',')
      .map((p) => aliases?.[p.toUpperCase()] ?? p)
      .join('、') + ` ${unit}`
  );
}

export function describeCronZh(parsed: ParsedCron): string {
  const dowMap: Record<string, string> = {
    '0': '周日',
    '1': '周一',
    '2': '周二',
    '3': '周三',
    '4': '周四',
    '5': '周五',
    '6': '周六',
    '7': '周日',
    SUN: '周日',
    MON: '周一',
    TUE: '周二',
    WED: '周三',
    THU: '周四',
    FRI: '周五',
    SAT: '周六',
  };

  const parts: string[] = [];

  if (parsed.month.raw !== '*') {
    parts.push(`在 ${describeSimpleList(parsed.month.raw, '月')}`);
  }

  if (parsed.dayOfMonth.hasLast) {
    parts.push(
      parsed.dayOfMonth.lastOffset > 0
        ? `每月倒数第 ${parsed.dayOfMonth.lastOffset + 1} 天`
        : '每月最后一天',
    );
  } else if (parsed.dayOfMonth.lastWeekday) {
    parts.push('每月最后一个工作日');
  } else if (parsed.dayOfMonth.nearestWeekday !== null) {
    parts.push(`每月距 ${parsed.dayOfMonth.nearestWeekday} 号最近的工作日`);
  } else if (parsed.dayOfMonth.raw !== '*' && parsed.dayOfMonth.raw !== '?') {
    parts.push(`每月 ${parsed.dayOfMonth.raw} 号`);
  }

  if (parsed.dayOfWeek.nthDow) {
    parts.push(
      `每月第 ${parsed.dayOfWeek.nthDow.nth} 个${WEEKDAY_ZH[parsed.dayOfWeek.nthDow.dow]}`,
    );
  } else if (parsed.dayOfWeek.lastDow !== null) {
    parts.push(`每月最后一个${WEEKDAY_ZH[parsed.dayOfWeek.lastDow]}`);
  } else if (parsed.dayOfWeek.raw !== '*' && parsed.dayOfWeek.raw !== '?') {
    parts.push(`仅${describeSimpleList(parsed.dayOfWeek.raw, '', dowMap).trim()}`);
  }

  if (parts.length === 0) {
    parts.push('每天');
  }

  const hRaw = parsed.hour.raw;
  const mRaw = parsed.minute.raw;
  const sRaw = parsed.second.raw;

  if (parsed.mode === '6' && /^\*\/(\d+)$/.test(sRaw) && mRaw === '*' && hRaw === '*') {
    parts.push(`每隔 ${sRaw.slice(2)} 秒`);
  } else if (/^\*\/(\d+)$/.test(mRaw) && hRaw === '*') {
    parts.push(`每隔 ${mRaw.slice(2)} 分钟`);
  } else if (hRaw === '*' && mRaw === '*') {
    parts.push(parsed.mode === '6' && sRaw !== '0' ? `每分钟第 ${sRaw} 秒` : '每分钟');
  } else if (/^\d+$/.test(hRaw) && /^\d+$/.test(mRaw)) {
    const timeStr =
      parsed.mode === '6' && /^\d+$/.test(sRaw)
        ? `${pad2(Number(hRaw))}:${pad2(Number(mRaw))}:${pad2(Number(sRaw))}`
        : `${pad2(Number(hRaw))}:${pad2(Number(mRaw))}`;
    parts.push(`于 ${timeStr}`);
  } else {
    parts.push(`${describeSimpleList(hRaw, '点')} ${describeSimpleList(mRaw, '分')}`);
    if (parsed.mode === '6' && sRaw !== '0') {
      parts.push(describeSimpleList(sRaw, '秒'));
    }
  }

  return `${parts.join('，')}触发`;
}
