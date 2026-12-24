import React, { useState } from 'react';
import { publicRpc } from './api';
import { WEEKDAYS, addDays, brl } from './lib';
import { Alert, Btn, Card, Field, Settings, inputCls, useAction, useLoad } from './ui';

export const bookingUrl = () => `${location.origin}${location.pathname}#agendar`;

export function ShareLink() {
  const [msg, setMsg] = useState('');
  const share = async () => {
    const url = bookingUrl();
    try {
      if (navigator.share) await navigator.share({ title: 'Agende seu horário', url });
      else { await navigator.clipboard.writeText(url); setMsg('Link copiado.'); }
    } catch (e: any) { if (e.name !== 'AbortError') setMsg(url); }
  };
  return (<>
    <Btn kind="ghost" className="w-full text-left" onClick={share}>🔗 Enviar link de agendamento</Btn>
    {msg && <p role="status" className="text-sm break-all">{msg}</p>}
  </>);
}

export function Booking({ settings }: { settings: Settings }) {
  const info = useLoad(() => publicRpc('booking_info', {}), []);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [barber, setBarber] = useState('');
  const [services, setServices] = useState<string[]>([]);
  const [date, setDate] = useState('');
  const [hour, setHour] = useState('');
  const [done, setDone] = useState(false);
  const act = useAction();
  const ready = barber && services.length && date;
  // a chave evita mostrar, mesmo por um instante, a lista de outra escolha ou já desatualizada
  const [version, setVersion] = useState(0);
  const key = [barber, services.join(), date, version].join('|');
  const slots = useLoad(async () => ({ key, list: ready ? await publicRpc<string[]>('free_slots', { barber_id: barber, service_ids: services, date }) : [] }), [key]);
  const free = slots.data?.key === key ? slots.data.list : null;
  const refresh = () => setVersion((v) => v + 1);
  const d = info.data;
  const chosen = (d?.services ?? []).filter((s: any) => services.includes(s.id));
  const total = chosen.reduce((sum: number, s: any) => sum + Number(s.price), 0);
  const days = d ? Array.from({ length: 31 }, (_, i) => addDays(d.today, i)).filter((x) => d.open_days.includes(new Date(x + 'T12:00').getDay())) : [];
  const label = (x: string) => `${WEEKDAYS[new Date(x + 'T12:00').getDay()]}, ${x.slice(8)}/${x.slice(5, 7)}`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      const digits = phone.replace(/\D/g, '');
      if (name.trim().length < 2) throw new Error('Informe o seu nome.');
      if (digits.length < 10 || digits.length > 11) throw new Error('Informe o celular com DDD.');
      if (!ready || !hour) throw new Error('Escolha barbeiro, serviço, dia e horário.');
      try {
        await publicRpc('book_online', { id, name, phone: digits, barber_id: barber, service_ids: services, date, time: hour });
      } catch (err) { setHour(''); refresh(); throw err; }
      setDone(true);
    });
  };

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 pb-10">
      <div className="pole h-3 rounded-full" />
      {settings.logo_url && <img src={settings.logo_url} alt="" className="mx-auto h-24" />}
      <h1 className="text-center text-3xl font-black">{settings.name}</h1>
      <Alert text={info.error} />
      {d && !d.enabled && <Card>O agendamento pelo link está desativado. Fale com a barbearia.</Card>}
      {done && (
        <Card className="space-y-2 text-center">
          <p className="text-2xl font-bold">Horário marcado! ✅</p>
          <p>{label(date)} às {hour}</p>
          <p>{d.barbers.find((b: any) => b.id === barber)?.name} · {chosen.map((s: any) => s.name).join(', ')}</p>
          <p className="font-bold">{brl(total)}</p>
          <p className="text-sm opacity-70">Guarde esta tela. Para cancelar ou remarcar, fale com a barbearia.</p>
          <Btn kind="ghost" onClick={() => { setDone(false); setId(crypto.randomUUID()); setHour(''); refresh(); }}>Marcar outro horário</Btn>
        </Card>
      )}
      {d?.enabled && !done && (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Seu nome"><input className={inputCls} autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Celular com DDD"><input className={inputCls} type="tel" autoComplete="tel-national" placeholder="(11) 99999-9999" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <div className="space-y-2">
            <span className="text-sm opacity-70">Barbeiro</span>
            <div className="grid grid-cols-2 gap-2">
              {d.barbers.map((b: any) => (
                <Btn key={b.id} kind={barber === b.id ? 'secondary' : 'ghost'} aria-pressed={barber === b.id} className="py-2" onClick={() => { setBarber(b.id); setHour(''); }}>
                  {b.photo_url && <img src={b.photo_url} alt="" className="mx-auto mb-1 size-14 rounded-full object-cover" />}{b.name}
                </Btn>
              ))}
            </div>
          </div>
          <Card>
            <span className="text-sm opacity-70">Serviços</span>
            {d.services.map((s: any) => (
              <label key={s.id} className="flex items-center gap-2 min-h-11">
                <input type="checkbox" className="size-5" checked={services.includes(s.id)}
                  onChange={() => { setHour(''); setServices(services.includes(s.id) ? services.filter((x) => x !== s.id) : [...services, s.id]); }} />
                <span className="flex-1">{s.name} <span className="text-sm opacity-60">{s.duration_min} min</span></span>
                <b>{brl(Number(s.price))}</b>
              </label>
            ))}
          </Card>
          <Field label="Dia">
            <select className={inputCls} value={date} onChange={(e) => { setDate(e.target.value); setHour(''); }}>
              <option value="">Escolha o dia…</option>{days.map((x) => <option key={x} value={x}>{label(x)}</option>)}
            </select>
          </Field>
          <div className="space-y-2">
            <span className="text-sm opacity-70">Horários livres</span>
            {!ready && <p className="text-sm">Escolha barbeiro, serviço e dia para ver os horários.</p>}
            <Alert text={slots.error} />
            {ready && free && !free.length && <p>Sem horários livres neste dia. Tente outro.</p>}
            <div className="grid grid-cols-4 gap-2">
              {ready && free?.map((t) => <Btn key={t} kind={hour === t ? 'primary' : 'ghost'} aria-pressed={hour === t} onClick={() => setHour(t)}>{t}</Btn>)}
            </div>
          </div>
          {chosen.length > 0 && <p className="text-xl font-bold">Total: {brl(total)}</p>}
          <Alert text={act.error} />
          <Btn type="submit" className="w-full" disabled={act.busy || !hour}>{act.busy ? 'Marcando…' : 'Confirmar agendamento'}</Btn>
        </form>
      )}
    </div>
  );
}
