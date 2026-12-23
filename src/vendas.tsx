import React, { useState } from 'react';
import { list, rpc } from './api';
import { brl, cents } from './lib';
import { Alert, Btn, Card, Empty, Field, Pay, Payments, inputCls, paymentsBody, paymentsOk, useAction, useApp, useLoad } from './ui';

export function Vendas() {
  const { me, can } = useApp();
  const data = useLoad(async () => {
    const [products, barbers, clients] = await Promise.all([list('products', '&order=description'), list('barbers', '&order=name'), list('clients', '&order=name')]);
    return { products, barbers, clients };
  }, []);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [final, setFinal] = useState('');
  const [barber, setBarber] = useState('');
  const [client, setClient] = useState('');
  const [negative, setNegative] = useState(false);
  const [pays, setPays] = useState<Pay[]>([{ method: 'pix', amount: '' }]);
  const [ok, setOk] = useState('');
  const [typed, setTyped] = useState(false);
  const act = useAction();
  const products = (data.data?.products ?? []).filter((p) => p.active);
  const q = search.toLowerCase();
  const chosen = products.filter((p) => cart[p.id]);
  const gross = chosen.reduce((s, p) => s + cents(p.price) * cart[p.id], 0);
  const total = final ? cents(final) : gross;
  // enquanto o valor não for digitado, o pagamento acompanha o total
  const effective = !typed ? [{ ...pays[0], amount: (total / 100).toFixed(2) }] : pays;
  const qty = (id: string, n: number) => { setOk(''); setCart((c) => { const next = { ...c, [id]: Math.max(0, n) }; if (!next[id]) delete next[id]; return next; }); };

  const submit = () => act.run(async () => {
    if (!paymentsOk(effective, total)) throw new Error('A soma dos pagamentos precisa ser igual ao total.');
    await rpc('sell', { idem_key: key, items: chosen.map((p) => ({ product_id: p.id, qty: cart[p.id] })), total: total / 100,
      barber_id: barber || null, client_id: client || null, allow_negative: negative, payments: paymentsBody(effective) });
    setOk(`Venda de ${brl(total / 100)} registrada.`);
    setKey(crypto.randomUUID()); setCart({}); setFinal(''); setPays([{ method: 'pix', amount: '' }]); setClient(''); setNegative(false); setTyped(false); data.reload();
  });

  return (
    <div className="space-y-3">
      {ok && <p role="status" className="rounded-xl bg-green-700 text-white px-4 py-3">{ok}</p>}
      <input aria-label="Pesquisar produto" className={inputCls} placeholder="Pesquisar produto ou código" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Alert text={data.error} />
      {products.filter((p) => cart[p.id] || `${p.description} ${p.code}`.toLowerCase().includes(q)).map((p) => (
        <Card key={p.id} className="flex items-center gap-2">
          <div className="flex-1"><div className="font-semibold">{p.description}</div><div className="text-sm opacity-70">{brl(Number(p.price))} · estoque {p.stock}{cart[p.id] ? ` · subtotal ${brl(cents(p.price) * cart[p.id] / 100)}` : ''}</div></div>
          {cart[p.id] && <><Btn kind="ghost" aria-label={`Tirar ${p.description}`} onClick={() => qty(p.id, cart[p.id] - 1)}>−</Btn><b>{cart[p.id]}</b></>}
          <Btn aria-label={`Adicionar ${p.description}`} onClick={() => qty(p.id, (cart[p.id] ?? 0) + 1)}>+</Btn>
        </Card>
      ))}
      {data.data && !products.length && <Empty>Cadastre produtos em Mais → Produtos.</Empty>}
      {chosen.length > 0 && (
        <Card className="space-y-3">
          <p className="text-2xl font-bold">Total: {brl(total / 100)}</p>
          {can('alterar_valores') && <Field label="Valor final (se diferente)"><input className={inputCls} inputMode="decimal" placeholder={(gross / 100).toFixed(2)} value={final} onChange={(e) => setFinal(e.target.value)} /></Field>}
          <Field label="Barbeiro (opcional)"><select className={inputCls} value={barber} onChange={(e) => setBarber(e.target.value)}><option value="">—</option>{data.data?.barbers.filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Cliente (opcional)"><select className={inputCls} value={client} onChange={(e) => setClient(e.target.value)}><option value="">—</option>{data.data?.clients.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Payments pays={effective} onChange={(p) => { setTyped(true); setPays(p); }} total={total} />
          {me.is_admin && chosen.some((p) => cart[p.id] > p.stock) && <label className="flex gap-2 items-center"><input type="checkbox" className="size-5" checked={negative} onChange={(e) => setNegative(e.target.checked)} />Autorizar estoque negativo</label>}
          <Alert text={act.error} />
          <Btn className="w-full" disabled={act.busy} onClick={submit}>Finalizar venda</Btn>
        </Card>
      )}
    </div>
  );
}
