import React, { useEffect, useState } from 'react';
import { list, rpc, saveRow } from './api';
import { addDays, brl, cents, day, phone, range, time, weekStart, WEEKDAYS } from './lib';
import { Alert, Btn, Card, Empty, Field, Modal, Pay, Payments, PhoneInput, inputCls, paymentsBody, paymentsOk, useAction, useApp, useLoad } from './ui';

export const STATUS: Record<string, string> = { agendado: 'Agendado', confirmado: 'Confirmado', em_atendimento: 'Em atendimento', concluido: 'Concluído', cancelado: 'Cancelado', nao_compareceu: 'Não compareceu' };
const closed = (s: string) => ['concluido', 'cancelado', 'nao_compareceu'].includes(s);

export function Agenda() {
  const { can } = useApp();
  const [date, setDate] = useState(day());
  const [view, setView] = useState('dia');
  const [barber, setBarber] = useState('');
  const [open, setOpen] = useState<any>(null); // {mode:'form'|'detail'|'finish', a, walkIn}
  const start = view === 'semana' ? weekStart(date) : date;
  const end = view === 'semana' ? addDays(start, 6) : date;
  const base = useLoad(async () => {
    const [barbers, services] = await Promise.all([list('barbers', '&order=name'), list('services', '&order=name')]);
    return { barbers, services };
  }, []);
  const appts = useLoad(() => rpc<any[]>('agenda', range(start, end)), [start, end]);
  // busca agendamentos novos (inclusive os feitos pelo link) ao voltar ao app e a cada minuto
  useEffect(() => {
    const refresh = () => { if (!document.hidden) appts.reload(); };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const items = (appts.data ?? []).filter((a) => !barber || a.barber_id === barber);
  const barbers = (base.data?.barbers ?? []).filter((b) => b.active);
  const done = () => { setOpen(null); appts.reload(); };

  const Row = ({ a }: { a: any }) => (
    <button type="button" onClick={() => setOpen({ mode: 'detail', a })} className="w-full text-left">
      <Card className={`border-l-4 ${a.status === 'concluido' ? 'border-green-600' : closed(a.status) ? 'border-neutral-400 opacity-60' : 'border-primary'}`}>
        <div className="flex justify-between font-semibold"><span>{time(a.starts_at)}–{time(a.ends_at)} · {a.client}</span><span>{brl(Number(a.total))}</span></div>
        <div className="text-sm opacity-70">{a.barber} · {a.items?.map((i: any) => i.name).join(', ')}</div>
        <div className="text-sm font-medium text-secondary dark:text-blue-300">{STATUS[a.status]}{a.walk_in && ' · encaixe'}{a.online && ` · pelo link (${a.created_name})`}{a.canceled_by_client && ' · cancelado pelo cliente'}</div>
      </Card>
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Btn kind="ghost" aria-label="Anterior" onClick={() => setDate(addDays(date, view === 'semana' ? -7 : -1))}>‹</Btn>
        <input aria-label="Data" type="date" className={inputCls} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Btn kind="ghost" aria-label="Próximo" onClick={() => setDate(addDays(date, view === 'semana' ? 7 : 1))}>›</Btn>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[['dia', 'Dia'], ['semana', 'Semana'], ['horarios', 'Horários']].map(([k, l]) => <Btn key={k} kind={view === k ? 'secondary' : 'ghost'} onClick={() => setView(k)}>{l}</Btn>)}
      </div>
      <select aria-label="Filtrar barbeiro" className={inputCls} value={barber} onChange={(e) => setBarber(e.target.value)}>
        <option value="">Todos os barbeiros</option>{barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <Btn onClick={() => setOpen({ mode: 'form' })}>+ Agendar</Btn>
        <Btn kind="secondary" onClick={() => setOpen({ mode: 'form', walkIn: true })}>Encaixe</Btn>
      </div>
      <Alert text={base.error || appts.error} />

      {view === 'dia' && (items.length ? items.map((a) => <Row key={a.id} a={a} />) : appts.data && <Empty>Nenhum atendimento neste dia.</Empty>)}
      {view === 'semana' && Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (
        <section key={d} className="space-y-2">
          <h3 className="font-bold">{WEEKDAYS[new Date(d + 'T12:00').getDay()]} {d.slice(8)}/{d.slice(5, 7)}</h3>
          {items.filter((a) => day(new Date(a.starts_at)) === d).map((a) => <Row key={a.id} a={a} />)}
        </section>
      ))}
      {view === 'horarios' && Array.from({ length: 30 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).map((slot) => {
        const from = new Date(`${date}T${slot}`).getTime(), to = from + 30 * 60_000;
        const here = items.filter((a) => !['cancelado', 'nao_compareceu'].includes(a.status) && new Date(a.starts_at).getTime() < to && new Date(a.ends_at).getTime() > from);
        return (
          <div key={slot} className="flex gap-2 border-t border-black/10 dark:border-white/10 pt-1">
            <span className="w-12 text-sm opacity-60">{slot}</span>
            <div className="flex-1 space-y-1">
              {here.map((a) => <button type="button" key={a.id} onClick={() => setOpen({ mode: 'detail', a })} className="block w-full rounded-lg bg-primary text-white text-left text-sm px-2 py-1">{a.client} · {a.barber}</button>)}
              {!here.length && <button type="button" onClick={() => setOpen({ mode: 'form', date, time: slot })} className="w-full text-left text-sm opacity-40 py-1">Livre — tocar para agendar</button>}
            </div>
          </div>
        );
      })}

      {open?.mode === 'form' && base.data && <Form {...open} day={date} barbers={barbers} services={base.data.services} onClose={done}
        onFinish={(a: any) => { appts.reload(); setOpen({ mode: 'finish', a }); }} />}
      {open?.mode === 'detail' && <Detail a={open.a} onClose={done} edit={() => setOpen({ mode: 'form', a: open.a })}
        finish={can('finalizar') ? () => setOpen({ mode: 'finish', a: open.a }) : null} />}
      {open?.mode === 'finish' && base.data && <Finish a={open.a} services={base.data.services} onClose={done} />}
    </div>
  );
}

function Detail({ a, onClose, edit, finish }: { a: any; onClose: () => void; edit: () => void; finish: null | (() => void) }) {
  const act = useAction();
  const set = (status: string) => act.run(async () => {
    if (status === 'cancelado' && !confirm('Cancelar este agendamento?')) return;
    await rpc('set_status', { id: a.id, status }); onClose();
  });
  return (
    <Modal title={a.client} onClose={onClose}>
      <Card>
        <p>{new Date(a.starts_at).toLocaleDateString('pt-BR')} · {time(a.starts_at)}–{time(a.ends_at)} · {a.barber}</p>
        <p>{phone(a.phone)}</p>
        {a.online && <p className="text-sm">Marcado pelo link. Nome informado: {a.created_name}</p>}
        {a.items?.map((i: any, n: number) => <p key={n} className="flex justify-between"><span>{i.name}</span><span>{brl(Number(i.price))}</span></p>)}
        <p className="mt-2 flex justify-between font-bold"><span>{STATUS[a.status]}</span><span>{brl(Number(a.total))}</span></p>
      </Card>
      <Alert text={act.error} />
      {!closed(a.status) && <>
        <div className="grid grid-cols-2 gap-2">
          {['agendado', 'confirmado', 'em_atendimento', 'nao_compareceu', 'cancelado'].filter((s) => s !== a.status).map((s) =>
            <Btn key={s} kind="ghost" disabled={act.busy} onClick={() => set(s)}>{s === 'cancelado' ? 'Cancelar agendamento' : STATUS[s]}</Btn>)}
          <Btn kind="secondary" onClick={edit}>Editar / remarcar</Btn>
        </div>
        {finish && <Btn className="w-full" onClick={finish}>Finalizar atendimento</Btn>}
      </>}
    </Modal>
  );
}

type Line = { service_id: string; price: string };

function ServiceLines({ services, lines, setLines }: { services: any[]; lines: Line[]; setLines: (l: Line[]) => void }) {
  const { can } = useApp();
  return (
    <div className="space-y-2">
      <span className="text-sm opacity-70">Serviços</span>
      {services.filter((s) => s.active || lines.some((l) => l.service_id === s.id)).map((s) => {
        const line = lines.find((l) => l.service_id === s.id);
        return (
          <div key={s.id} className="flex items-center gap-2">
            <label className="flex flex-1 items-center gap-2 min-h-11">
              <input type="checkbox" className="size-5" checked={!!line}
                onChange={() => setLines(line ? lines.filter((l) => l !== line) : [...lines, { service_id: s.id, price: Number(s.price).toFixed(2) }])} />
              {s.name} <span className="text-sm opacity-60">{s.duration_min} min{!line && ` · ${brl(Number(s.price))}`}</span>
            </label>
            {line && <input aria-label={`Preço de ${s.name}`} className={`${inputCls} !w-28`} inputMode="decimal" value={line.price} disabled={!can('alterar_valores')}
              onChange={(e) => setLines(lines.map((l) => (l === line ? { ...l, price: e.target.value } : l)))} />}
          </div>
        );
      })}
      {!services.length && <p className="text-sm">Cadastre um serviço antes (Mais → Serviços).</p>}
    </div>
  );
}
const toItems = (lines: Line[]) => lines.map((l) => ({ service_id: l.service_id, price: cents(l.price) / 100 }));
const sum = (lines: Line[]) => lines.reduce((s, l) => s + cents(l.price), 0);

function Form({ a, walkIn, day: current, date: d0, time: t0, barbers, services, onClose, onFinish }: any) {
  const { can } = useApp();
  const start = a ? new Date(a.starts_at) : new Date();
  const [id] = useState(() => a?.id ?? crypto.randomUUID());
  const [client, setClient] = useState(a?.client_id ?? '');
  const [search, setSearch] = useState('');
  const [quick, setQuick] = useState<{ name: string; phone: string } | null>(null);
  const [barber, setBarber] = useState(a?.barber_id ?? '');
  const [date, setDate] = useState(a ? day(start) : walkIn ? day() : d0 ?? current);
  const [hour, setHour] = useState(a || walkIn ? time(start) : t0 ?? '09:00');
  const [lines, setLines] = useState<Line[]>(a?.items?.map((i: any) => ({ service_id: i.service_id, price: Number(i.price).toFixed(2) })) ?? []);
  const clients = useLoad(() => list('clients', '&order=name'), []);
  const act = useAction();
  const q = search.toLowerCase();
  const options = (clients.data ?? []).filter((c) => c.id === client || (c.active && (c.name.toLowerCase().includes(q) || (q.replace(/\D/g, '') && c.phone_digits.includes(q.replace(/\D/g, ''))))));
  const duration = lines.reduce((s, l) => s + (services.find((x: any) => x.id === l.service_id)?.duration_min ?? 0), 0);

  const addClient = () => act.run(async () => {
    const digits = quick!.phone.replace(/\D/g, '');
    const existing = clients.data?.find((c) => c.phone_digits === digits);
    const c = existing ?? await saveRow('clients', quick);
    setClient(c.id); setQuick(null); setSearch(''); clients.reload();
    if (existing) act.setError(`Telefone já cadastrado: ${existing.name} foi selecionado.`);
  });

  const submit = (finishNow: boolean) => act.run(async () => {
    if (!client || !barber || !lines.length) throw new Error('Selecione cliente, barbeiro e ao menos um serviço.');
    const starts = new Date(`${date}T${hour}`);
    await rpc('save_appointment', { id, client_id: client, barber_id: barber, starts_at: starts.toISOString(), walk_in: !!walkIn, items: toItems(lines) });
    if (!finishNow) return onClose();
    const found = (await rpc<any[]>('agenda', range(date, date))).find((x) => x.id === id);
    onFinish(found);
  });

  return (
    <Modal title={walkIn ? 'Atendimento por encaixe' : a ? 'Editar agendamento' : 'Novo agendamento'} onClose={onClose}>
      <Field label="Buscar cliente"><input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome ou celular" /></Field>
      <Field label="Cliente">
        <select className={inputCls} value={client} onChange={(e) => { setClient(e.target.value); const c = clients.data?.find((x) => x.id === e.target.value); if (!barber && c?.preferred_barber_id) setBarber(c.preferred_barber_id); }}>
          <option value="">Selecione…</option>{options.map((c) => <option key={c.id} value={c.id}>{c.name} · {phone(c.phone)}</option>)}
        </select>
      </Field>
      {quick ? (
        <Card className="space-y-2">
          <Field label="Nome do novo cliente"><input className={inputCls} value={quick.name} onChange={(e) => setQuick({ ...quick, name: e.target.value })} /></Field>
          <Field label="Celular"><PhoneInput value={quick.phone} onChange={(x) => setQuick({ ...quick, phone: x })} /></Field>
          <Btn disabled={act.busy} onClick={addClient}>Salvar cliente</Btn>
        </Card>
      ) : <Btn kind="ghost" onClick={() => setQuick({ name: search, phone: '' })}>+ Cliente rápido</Btn>}
      <Field label="Barbeiro">
        <select className={inputCls} value={barber} onChange={(e) => setBarber(e.target.value)}>
          <option value="">Selecione…</option>{barbers.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Dia"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Horário"><input type="time" className={inputCls} value={hour} onChange={(e) => setHour(e.target.value)} /></Field>
      </div>
      <ServiceLines services={services} lines={lines} setLines={setLines} />
      <p className="font-bold">Duração: {duration} min · Total: {brl(sum(lines) / 100)}</p>
      <Alert text={act.error} />
      <div className="grid gap-2">
        <Btn disabled={act.busy} onClick={() => submit(false)}>{walkIn ? 'Deixar em aberto' : 'Salvar'}</Btn>
        {walkIn && can('finalizar') && <Btn kind="secondary" disabled={act.busy} onClick={() => submit(true)}>Finalizar agora</Btn>}
      </div>
    </Modal>
  );
}

function Finish({ a, services, onClose }: { a: any; services: any[]; onClose: () => void }) {
  const { can } = useApp();
  const [key] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState<Line[]>(a.items.map((i: any) => ({ service_id: i.service_id, price: Number(i.price).toFixed(2) })));
  const [discount, setDiscount] = useState('');
  const [pays, setPays] = useState<Pay[]>([{ method: 'pix', amount: Number(a.total).toFixed(2) }]);
  const act = useAction();
  const total = sum(lines) - cents(discount);
  // com uma só forma de pagamento, o valor acompanha o total
  const change = (next: Line[], disc: string) => {
    setLines(next); setDiscount(disc);
    if (pays.length === 1) setPays([{ ...pays[0], amount: ((sum(next) - cents(disc)) / 100).toFixed(2) }]);
  };
  const submit = () => act.run(async () => {
    if (total < 0) throw new Error('O desconto é maior que o total.');
    if (!paymentsOk(pays, total)) throw new Error('A soma dos pagamentos precisa ser igual ao total.');
    await rpc('finalize_appointment', { idem_key: key, appointment_id: a.id, items: toItems(lines), total: total / 100, payments: paymentsBody(pays) });
    onClose();
  });
  return (
    <Modal title={`Finalizar · ${a.client}`} onClose={onClose}>
      <ServiceLines services={services} lines={lines} setLines={(l) => change(l, discount)} />
      {can('alterar_valores') && <Field label="Desconto (R$)"><input className={inputCls} inputMode="decimal" value={discount} onChange={(e) => change(lines, e.target.value)} /></Field>}
      <p className="text-2xl font-bold">Total: {brl(total / 100)}</p>
      <Payments pays={pays} onChange={setPays} total={total} />
      <Alert text={act.error} />
      <Btn className="w-full" disabled={act.busy} onClick={submit}>Confirmar pagamento</Btn>
    </Modal>
  );
}
