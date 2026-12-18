import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from '../src/pages/DashboardPage';

test('renders the operational dashboard with period filter and quick actions', () => {
  render(<MemoryRouter><DashboardPage /></MemoryRouter>);

  expect(screen.getByRole('combobox', { name: /período do dashboard/i })).toHaveValue('Últimos 30 dias');
  expect(screen.getByRole('link', { name: /nova venda/i })).toHaveAttribute('href', '/admin/vendas');
  expect(screen.getByText(/aguardando aprovação/i)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: /período do dashboard/i }), { target: { value: 'Este mês' } });
  expect(screen.getByRole('combobox', { name: /período do dashboard/i })).toHaveValue('Este mês');
});

test('permite aplicar um dia específico e um intervalo', () => {
  render(<MemoryRouter><DashboardPage /></MemoryRouter>);
  const period = screen.getByRole('combobox', { name: /período do dashboard/i });
  fireEvent.change(period, { target: { value: 'Dia específico' } });
  fireEvent.change(screen.getByLabelText('Dia', { exact: true }), { target: { value: '2026-12-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar período' }));
  expect(screen.getByText('10/12/2026')).toBeInTheDocument();
  fireEvent.change(period, { target: { value: 'Intervalo personalizado' } });
  fireEvent.change(screen.getByLabelText('De', { exact: true }), { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByLabelText('Até', { exact: true }), { target: { value: '2026-12-07' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar período' }));
  expect(screen.getByText('01/12/2026 a 07/12/2026')).toBeInTheDocument();
});
