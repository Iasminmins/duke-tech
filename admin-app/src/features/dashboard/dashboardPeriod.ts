import { localDayKey } from '../../lib/dateUtils';

export const dashboardPeriods = ['Hoje', 'Ontem', 'Esta semana', 'Semana passada', 'Últimos 7 dias', 'Últimos 30 dias', 'Este mês', 'Mês passado', 'Dia específico', 'Intervalo personalizado'] as const;
export type DashboardPeriod = typeof dashboardPeriods[number];
export type DayRange = { start: string; end: string };

// Calendar arithmetic uses UTC noon so the browser's timezone cannot shift the day.
export function shiftDay(day: string, amount: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function isValidDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) && shiftDay(day, 0) === day;
}

export function periodDays(period: DashboardPeriod, today: string): DayRange {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = shiftDay(today, -((weekday + 6) % 7));
  const month = `${today.slice(0, 7)}-01`;
  const previousMonthEnd = shiftDay(month, -1);
  switch (period) {
    case 'Hoje': return { start: today, end: today };
    case 'Ontem': { const yesterday = shiftDay(today, -1); return { start: yesterday, end: yesterday }; }
    case 'Esta semana': return { start: monday, end: today };
    case 'Semana passada': return { start: shiftDay(monday, -7), end: shiftDay(monday, -1) };
    case 'Últimos 7 dias': return { start: shiftDay(today, -6), end: today };
    case 'Últimos 30 dias': return { start: shiftDay(today, -29), end: today };
    case 'Este mês': return { start: month, end: today };
    case 'Mês passado': return { start: `${previousMonthEnd.slice(0, 7)}-01`, end: previousMonthEnd };
    default: return { start: today, end: today };
  }
}

// Resolve midnight in São Paulo using the timezone offset for the selected date.
export function startOfAppDay(day: string): string {
  const midnight = new Date(`${day}T00:00:00Z`);
  let instant = midnight.getTime();
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  let previous = NaN;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    const represented = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
    const difference = midnight.getTime() - represented;
    if (!difference) break;
    const next = instant + difference;
    // Some historical DST transitions skipped midnight entirely.
    if (next === previous) { instant = Math.max(instant, next); break; }
    previous = instant;
    instant = next;
  }
  return new Date(instant).toISOString();
}

export function dashboardToday(): string { return localDayKey(new Date().toISOString()); }

export function formatDay(day: string): string {
  const [year, month, date] = day.split('-');
  return `${date}/${month}/${year}`;
}
