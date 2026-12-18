import { describe, expect, test } from 'vitest';
import { isValidDay, periodDays, shiftDay, startOfAppDay } from '../src/features/dashboard/dashboardPeriod';

describe('períodos do dashboard', () => {
  test('separa semanas de segunda a domingo, inclusive na virada do ano', () => {
    expect(periodDays('Esta semana', '2027-01-03')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
    expect(periodDays('Semana passada', '2027-01-03')).toEqual({ start: '2026-12-21', end: '2026-12-27' });
  });

  test('calcula meses e dias de calendário', () => {
    expect(periodDays('Mês passado', '2028-03-12')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(shiftDay('2028-02-29', 1)).toBe('2028-03-01');
    expect(isValidDay('2027-02-29')).toBe(false);
    expect(isValidDay('2028-02-29')).toBe(true);
    expect(isValidDay('')).toBe(false);
  });

  test('usa meia-noite de São Paulo para os limites da consulta', () => {
    expect(startOfAppDay('2026-12-18')).toBe('2026-12-18T03:00:00.000Z');
    expect(startOfAppDay('2026-12-19')).toBe('2026-12-19T03:00:00.000Z');
    expect(startOfAppDay('2018-11-04')).toBe('2018-11-04T03:00:00.000Z');
  });
});
