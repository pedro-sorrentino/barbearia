import React, { useState } from 'react';
import { list, rpc } from './api';
import { Filters, METHODS, Op, WEEKDAYS, brl, dateTime, day, preset, range, summarize } from './lib';
import { Alert, Btn, Card, Empty, Field, inputCls, useAction, useApp, useLoad } from './ui';

function usePeriod() {
  const [kind, setKind] = useState('dia');
  const [[from, to], set] = useState(() => preset('dia'));
  const ui = (
    <div className="space-y-2 print:hidden">
      <div className="grid grid-cols-4 gap-1">
        {[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['outro', 'Período']].map(([k, l]) =>
          <Btn key={k} kind={kind === k ? 'secondary' : 'ghost'} onClick={() => { setKind(k); if (k !== 'outro') set(preset(k)); }}>{l}</Btn>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="De"><input type="date" className={inputCls} value={from} onChange={(e) => { if (e.target.value) { setKind('outro'); set([e.target.value, to < e.target.value ? e.target.value : to]); } }} /></Field>
        <Field label="Até"><input type="date" className={inputCls} value={to} min={from} onChange={(e) => { if (e.target.value) { setKind('outro'); set([from, e.target.value]); } }} /></Field>
      </div>
    </div>
  );
  return { from, to, ui };
}

function Bars({ title, data }: { title: string; data: [string, number][] }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => Math.abs(d[1])), 1);
  return (
    <Card className="space-y-2">
      <h3 className="font-bold">{title}</h3>
      {data.map(([k, v]) => (
        <div key={k}>
          <div className="flex justify-between text-sm"><span>{k}</span><span>{brl(v)}</span></div>
          <div className="h-2 rounded bg-black/10 dark:bg-white/10"><div className={`h-2 rounded ${v < 0 ? 'bg-neutral-500' : 'bg-primary'}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></div>
        </div>
      ))}
    </Card>
  );
}
const Stat = ({ label, value }: { label: string; value: string | number }) => <Card><div className="text-sm opacity-70">{label}</div><div className="text-xl font-bold">{value}</div></Card>;

async function exportCsv(rows: ReturnType<typeof summarize>['rows'], name: string) {
  const esc = (s: any) => { let t = String(s ?? ''); if (/^[=+\-@]/.test(t) && !/^-?\d/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  const lines = [['Data', 'Tipo', 'Cliente', 'Barbeiro', 'Itens', 'Pagamentos', 'Valor'], ...rows.map((o) => [
    dateTime(o.at), (o.reverses_id ? 'Estorno ' : '') + (o.kind === 'servico' ? 'Serviço' : 'Produto'), o.client, o.barber,
    o.items.map((i) => i.name).join(', '), o.payments.map((p) => `${METHODS[p.method]} ${Number(p.amount).toFixed(2).replace('.', ',')}`).join(' + '),
    o.value.toFixed(2).replace('.', ',')])];
  const file = new File(['\ufeff' + lines.map((l) => l.map(esc).join(';')).join('\r\n')], `${name}.csv`, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad/.test(navigator.userAgent)) { await navigator.share({ files: [file] }).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function Relatorios() {
  const period = usePeriod();
  const [f, setF] = useState<Filters>({});
  const base = useLoad(async () => {
    const [barbers, services, products] = await Promise.all([list('barbers', '&order=name'), list('services', '&order=name'), list('products', '&order=description')]);
    return { barbers, items: [...services.map((s) => [s.id, s.name]), ...products.map((p) => [p.id, p.description])] };
  }, []);
  const ops = useLoad(() => rpc<Op[]>('report', range(period.from, period.to)), [period.from, period.to]);
  const s = summarize(ops.data ?? [], f);
  const sel = (key: keyof Filters, label: string, options: string[][]) => (
    <Field label={label}><select className={inputCls} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value })}>
      <option value="">Todos</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
  );
  return (
    <div className="space-y-3">
      {period.ui}
      <div className="grid grid-cols-2 gap-2 print:hidden">
        {sel('barber', 'Barbeiro', (base.data?.barbers ?? []).map((b) => [b.id, b.name]))}
        {sel('item', 'Serviço ou produto', base.data?.items ?? [])}
        {sel('kind', 'Categoria', [['servico', 'Serviços'], ['produto', 'Produtos']])}
        {sel('method', 'Pagamento', Object.entries(METHODS))}
        {sel('weekday', 'Dia da semana', WEEKDAYS.map((w, i) => [String(i), w]))}
      </div>
      <Alert text={ops.error || base.error} />
      {ops.data && <>
        <p className="hidden print:block">Período: {period.from.split('-').reverse().join('/')} a {period.to.split('-').reverse().join('/')}</p>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Faturamento" value={brl(s.total)} /><Stat label="Ticket médio" value={brl(s.ticket)} />
          <Stat label="Serviços" value={brl(s.servico)} /><Stat label="Produtos" value={brl(s.produto)} />
          <Stat label="Atendimentos" value={s.atendimentos} /><Stat label="Vendas" value={s.vendas} />
        </div>
        <Bars title="Por dia" data={s.days} /><Bars title="Por barbeiro" data={s.barbers} /><Bars title="Por serviço" data={s.services} />
        <Bars title="Por produto" data={s.products} /><Bars title="Por forma de pagamento" data={s.methods} />
        <div className="grid grid-cols-2 gap-2 print:hidden">
          <Btn kind="secondary" onClick={() => exportCsv(s.rows, `relatorio-${period.from}-a-${period.to}`)}>Excel (CSV)</Btn>
          <Btn kind="secondary" onClick={() => window.print()}>PDF / Imprimir</Btn>
        </div>
      </>}
    </div>
  );
}

export function Caixa() {
  const { can } = useApp();
  const period = usePeriod();
  const ops = useLoad(() => rpc<Op[]>('report', range(period.from, period.to)), [period.from, period.to]);
  const closings = useLoad(() => list('cash_closings', '&order=closed_at.desc'), []);
  const act = useAction();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const s = summarize(ops.data ?? []);
  const close = () => act.run(async () => {
    if (period.from > day()) throw new Error('Não é possível fechar um período futuro.');
    if (!confirm(`Fechar o caixa de ${period.from.split('-').reverse().join('/')} a ${period.to.split('-').reverse().join('/')}?\nTotal: ${brl(s.total)}`)) return;
    await rpc('close_cash', { idem_key: key, ...range(period.from, period.to) });
    setKey(crypto.randomUUID()); closings.reload(); ops.reload();
  });
  const reverse = (o: Op) => act.run(async () => {
    const reason = prompt('Motivo do estorno (fica registrado):');
    if (!reason?.trim()) return;
    await rpc('reverse_operation', { id: o.id, reason }); ops.reload();
  });
  return (
    <div className="space-y-3">
      {period.ui}
      <Alert text={ops.error || closings.error || act.error} />
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Total" value={brl(s.total)} /><Stat label="Movimentações" value={s.rows.length} />
        <Stat label="Serviços" value={brl(s.servico)} /><Stat label="Produtos" value={brl(s.produto)} />
      </div>
      <Bars title="Formas de pagamento" data={s.methods} />
      <Btn className="w-full" disabled={act.busy || !ops.data} onClick={close}>Fechar caixa</Btn>
      <h3 className="font-bold">Movimentações</h3>
      {s.rows.slice().reverse().map((o) => (
        <Card key={o.id}>
          <div className="flex justify-between font-semibold"><span>{o.reverses_id ? 'Estorno · ' : ''}{o.items.map((i) => (i.qty > 1 ? `${i.qty}× ` : '') + i.name).join(', ')}</span><span>{brl(Number(o.total))}</span></div>
          <div className="text-sm opacity-70">{dateTime(o.at)} · {o.payments.map((p) => `${METHODS[p.method]} ${brl(Number(p.amount))}`).join(' + ')}</div>
          <div className="text-sm opacity-70">{[o.client, o.barber, `por ${o.user}`, o.reason && `motivo: ${o.reason}`].filter(Boolean).join(' · ')}</div>
          {o.reversed && <div className="text-sm text-red-600">Estornado</div>}
          {can('estornar') && !o.reversed && !o.reverses_id && <Btn kind="ghost" disabled={act.busy} onClick={() => reverse(o)}>Estornar</Btn>}
        </Card>
      ))}
      {ops.data && !s.rows.length && <Empty>Sem movimentações no período.</Empty>}
      <h3 className="font-bold">Histórico de fechamentos</h3>
      {closings.data?.map((c) => (
        <Card key={c.id}>
          <div className="flex justify-between font-semibold"><span>{dateTime(c.period_start)} a {dateTime(c.period_end)}</span><span>{brl(Number(c.totals.total))}</span></div>
          <div className="text-sm opacity-70">Serviços {brl(Number(c.totals.servico))} · Produtos {brl(Number(c.totals.produto))}</div>
          <div className="text-sm opacity-70">{Object.entries(c.totals.pagamentos).map(([m, v]) => `${METHODS[m]} ${brl(Number(v))}`).join(' · ')}</div>
          <div className="text-sm opacity-70">Fechado por {c.closed_by_name} em {dateTime(c.closed_at)}</div>
        </Card>
      ))}
    </div>
  );
}
