import { useState } from 'react';
import { dashboardPeriods, dashboardToday, formatDay, isValidDay, periodDays, type DashboardPeriod, type DayRange } from './dashboardPeriod';

export type AppliedDashboardPeriod = DayRange & { period: DashboardPeriod };

export function DashboardPeriodFilter({ applied, onApply }: { applied: AppliedDashboardPeriod; onApply: (value: AppliedDashboardPeriod) => void }) {
  const [selection, setSelection] = useState<DashboardPeriod>(applied.period);
  const [start, setStart] = useState(applied.start);
  const [end, setEnd] = useState(applied.end);
  const [error, setError] = useState('');
  const custom = selection === 'Dia específico' || selection === 'Intervalo personalizado';

  function selectPeriod(period: DashboardPeriod) {
    setSelection(period);
    setError('');
    if (period === 'Dia específico' || period === 'Intervalo personalizado') {
      setStart(applied.start);
      setEnd(applied.end);
      return;
    }
    onApply({ period, ...periodDays(period, dashboardToday()) });
  }

  return <div className="dashboard-period-filter">
    <label className="dashboard-period-select">
      <span>Período</span>
      <select className="period-button" aria-label="Período do dashboard" value={selection} onChange={event => selectPeriod(event.target.value as DashboardPeriod)}>
        {dashboardPeriods.map(period => <option key={period}>{period}</option>)}
      </select>
    </label>
    {custom && <form className="dashboard-period-form" onSubmit={event => {
      event.preventDefault();
      const last = selection === 'Dia específico' ? start : end;
      if (!isValidDay(start) || !isValidDay(last) || start > last) {
        setError('Informe datas válidas. O fim deve ser igual ou posterior ao início.');
        return;
      }
      setError('');
      onApply({ period: selection, start, end: last });
    }}>
      <label>{selection === 'Dia específico' ? 'Dia' : 'De'}<input type="date" required value={start} onChange={event => setStart(event.target.value)} /></label>
      {selection === 'Intervalo personalizado' && <label>Até<input type="date" required min={start} value={end} onChange={event => setEnd(event.target.value)} /></label>}
      <button className="btn" type="submit">Aplicar período</button>
      {error && <span className="dashboard-period-error" role="alert">{error}</span>}
    </form>}
    <span className="dashboard-period-range">{formatDay(applied.start)}{applied.start !== applied.end && ` a ${formatDay(applied.end)}`}</span>
  </div>;
}
