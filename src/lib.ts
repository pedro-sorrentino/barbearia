// Regras puras: dinheiro, datas e cálculo dos relatórios.
export const METHODS: Record<string, string> = { pix: 'PIX', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', outro: 'Outro' };
export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const cents = (v: any) => Math.round(Number(String(v ?? '').replace(',', '.')) * 100) || 0;
/** (00) 00000-0000 — parênteses e traço aparecem durante a digitação. */
export const phone = (v: string | null | undefined) => {
  const d = String(v ?? '').replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d && `(${d}`;
  const rest = d.slice(2), cut = rest[0] === '9' ? 5 : 4; // celular ou fixo
  return `(${d.slice(0, 2)}) ${rest.slice(0, cut)}${rest.length > cut ? '-' + rest.slice(cut) : ''}`;
};
export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const pad = (n: number) => String(n).padStart(2, '0');
export const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const time = (iso: string | Date) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export const addDays = (s: string, n: number) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return day(d); };
export const weekStart = (s: string) => addDays(s, -((new Date(s + 'T12:00').getDay() + 6) % 7)); // segunda
export const range = (from: string, to: string) => ({ from: new Date(from + 'T00:00').toISOString(), to: new Date(addDays(to, 1) + 'T00:00').toISOString() });
export function preset(kind: string, ref = day()): [string, string] {
  if (kind === 'semana') { const s = weekStart(ref); return [s, addDays(s, 6)]; }
  if (kind === 'mes') { const d = new Date(ref + 'T12:00'); return [ref.slice(0, 8) + '01', day(new Date(d.getFullYear(), d.getMonth() + 1, 0))]; }
  return [ref, ref];
}

export type Op = {
  id: string; at: string; kind: 'servico' | 'produto'; total: number; reverses_id: string | null; reversed: boolean; reason: string | null;
  barber_id: string | null; barber: string | null; client: string | null; user: string;
  items: { ref: string; name: string; qty: number; amount: number }[]; payments: { method: string; amount: number }[];
};
export type Filters = { barber?: string; item?: string; kind?: string; method?: string; weekday?: string };

export function summarize(ops: Op[], f: Filters = {}) {
  let total = 0, servico = 0, produto = 0, validTotal = 0, atendimentos = 0, vendas = 0;
  const barbers: Record<string, number> = {}, services: Record<string, number> = {}, products: Record<string, number> = {},
    methods: Record<string, number> = {}, days: Record<string, number> = {};
  const add = (o: Record<string, number>, k: string, v: number) => { o[k] = (o[k] || 0) + v; };
  const rows: (Op & { value: number })[] = [];
  for (const o of ops) {
    if (f.barber && o.barber_id !== f.barber) continue;
    if (f.kind && o.kind !== f.kind) continue;
    if (f.weekday && String(new Date(o.at).getDay()) !== f.weekday) continue;
    const items = f.item ? o.items.filter((i) => i.ref === f.item) : o.items;
    if (!items.length) continue;
    const all = cents(o.total);
    const itemSum = items.reduce((s, i) => s + cents(i.amount), 0);
    let share = 1; // fração do lançamento paga pela forma filtrada
    if (f.method) {
      const paid = o.payments.filter((p) => p.method === f.method).reduce((s, p) => s + cents(p.amount), 0);
      if (!paid) continue;
      share = paid / all;
    }
    const value = Math.round(itemSum * share);
    total += value;
    o.kind === 'servico' ? (servico += value) : (produto += value);
    if (!o.reverses_id && !o.reversed) { validTotal += value; o.kind === 'servico' ? atendimentos++ : vendas++; }
    add(barbers, o.barber || 'Sem barbeiro', value);
    add(days, new Date(o.at).toLocaleDateString('pt-BR'), value);
    for (const i of items) add(o.kind === 'servico' ? services : products, i.name, Math.round(cents(i.amount) * share));
    for (const p of o.payments) {
      if (!f.method || p.method === f.method) add(methods, METHODS[p.method], Math.round(cents(p.amount) * (all ? itemSum / all : 0)));
    }
    rows.push({ ...o, value: value / 100 });
  }
  const reais = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => [k, v / 100] as [string, number]);
  const sorted = (o: Record<string, number>) => reais(o).sort((a, b) => b[1] - a[1]);
  const count = atendimentos + vendas;
  return {
    total: total / 100, servico: servico / 100, produto: produto / 100, atendimentos, vendas,
    ticket: count ? Math.round(validTotal / count) / 100 : 0,
    barbers: sorted(barbers), services: sorted(services), products: sorted(products), methods: sorted(methods), days: reais(days), rows,
  };
}
