import React, { useState } from 'react';
import { list, rpc, saveRow, upload } from './api';
import { brl, cents, dateTime, phone } from './lib';
import { Alert, Btn, Card, Empty, Field, Modal, inputCls, PhoneInput, useAction, useApp, useLoad } from './ui';

type F = { key: string; label: string; type?: 'money' | 'int' | 'tel' | 'photo' | 'barber'; required?: boolean };
type Def = { title: string; table: string; label: string; fields: F[]; sub: (r: any) => string };

export const DEFS: Record<string, Def> = {
  barbeiros: { title: 'Barbeiros', table: 'barbers', label: 'name', sub: (r) => phone(r.phone), fields: [
    { key: 'name', label: 'Nome', required: true }, { key: 'phone', label: 'Telefone', type: 'tel' }, { key: 'photo_url', label: 'Foto', type: 'photo' }] },
  clientes: { title: 'Clientes', table: 'clients', label: 'name', sub: (r) => phone(r.phone), fields: [
    { key: 'name', label: 'Nome', required: true }, { key: 'phone', label: 'Celular', type: 'tel', required: true }, { key: 'preferred_barber_id', label: 'Barbeiro preferido', type: 'barber' }] },
  servicos: { title: 'Serviços', table: 'services', label: 'name', sub: (r) => `${brl(Number(r.price))} · ${r.duration_min} min`, fields: [
    { key: 'name', label: 'Nome', required: true }, { key: 'description', label: 'Descrição' }, { key: 'price', label: 'Preço (R$)', type: 'money', required: true }, { key: 'duration_min', label: 'Duração (minutos)', type: 'int', required: true }] },
  produtos: { title: 'Produtos', table: 'products', label: 'description', sub: (r) => `${r.code} · ${brl(Number(r.price))} · estoque ${r.stock}${r.stock <= r.min_stock ? ' ⚠️ baixo' : ''}`, fields: [
    { key: 'description', label: 'Descrição', required: true }, { key: 'code', label: 'Código', required: true }, { key: 'price', label: 'Preço (R$)', type: 'money', required: true },
    { key: 'stock', label: 'Estoque', type: 'int', required: true }, { key: 'min_stock', label: 'Estoque mínimo', type: 'int', required: true }] },
};

export function Cadastro({ id }: { id: string }) {
  const def = DEFS[id];
  const [search, setSearch] = useState('');
  const [inactive, setInactive] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  const rows = useLoad(() => list(def.table, `&order=${def.label}`), [def.table]);
  const q = search.toLowerCase();
  const digits = /^[\d\s()-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const shown = (rows.data ?? []).filter((r) => r.active !== inactive && (`${r[def.label]} ${r.phone ?? ''} ${r.code ?? ''}`.toLowerCase().includes(q) || (!!digits && String(r.phone ?? '').replace(/\D/g, '').includes(digits))));
  return (
    <div className="space-y-3">
      <input aria-label="Pesquisar" className={inputCls} placeholder="Pesquisar" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <Btn onClick={() => setEdit({})}>+ Novo</Btn>
        <Btn kind="ghost" onClick={() => setInactive(!inactive)}>{inactive ? 'Ver ativos' : 'Ver desativados'}</Btn>
      </div>
      <Alert text={rows.error} />
      {shown.map((r) => (
        <Card key={r.id} className="flex items-center gap-3">
          {r.photo_url && <img src={r.photo_url} alt="" className="size-12 rounded-full object-cover" />}
          <button type="button" className="flex-1 text-left" onClick={() => setEdit(r)}>
            <div className="font-semibold">{r[def.label]}</div><div className="text-sm opacity-70">{def.sub(r)}</div>
          </button>
          {id === 'clientes' && <Btn kind="ghost" onClick={() => setHistory(r)}>Histórico</Btn>}
        </Card>
      ))}
      {rows.data && !shown.length && <Empty>Nenhum registro.</Empty>}
      {edit && <Edit def={def} row={edit} onClose={() => { setEdit(null); rows.reload(); }} />}
      {history && <History client={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function Edit({ def, row, onClose }: { def: Def; row: any; onClose: () => void }) {
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(def.fields.map((f) => [f.key, row[f.key] ?? ''])));
  const barbers = useLoad(() => list('barbers', '&order=name'), []);
  const act = useAction();
  const save = (patch: object = {}) => act.run(async () => {
    const body: any = {};
    for (const f of def.fields) {
      const x = String(v[f.key]).trim();
      if (f.required && !x) throw new Error(`Preencha: ${f.label}`);
      body[f.key] = f.type === 'money' ? cents(x) / 100 : f.type === 'int' ? Math.trunc(Number(x)) : x || null;
    }
    // só envia o estoque quando foi alterado, para não desfazer vendas feitas enquanto a tela estava aberta
    if (row.id && 'stock' in body && body.stock === row.stock) delete body.stock;
    await saveRow(def.table, { ...body, ...patch }, row.id);
    onClose();
  });
  return (
    <Modal title={row.id ? 'Editar' : 'Novo cadastro'} onClose={onClose}>
      {def.fields.map((f) => (
        <Field key={f.key} label={f.label}>
          {f.type === 'barber' ? (
            <select className={inputCls} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>
              <option value="">Nenhum</option>{barbers.data?.filter((b) => b.active || b.id === v[f.key]).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          ) : f.type === 'photo' ? (
            <input type="file" accept="image/*" className={inputCls} onChange={(e) => { const file = e.target.files?.[0]; if (file) act.run(async () => { const url = await upload(file); setV((o) => ({ ...o, [f.key]: url })); }); }} />
          ) : f.type === 'tel' ? (
            <PhoneInput value={v[f.key]} onChange={(x) => setV({ ...v, [f.key]: x })} />
          ) : (
            <input className={inputCls} value={v[f.key]} type="text" inputMode={f.type === 'money' ? 'decimal' : f.type === 'int' ? 'numeric' : undefined}
              onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
          )}
        </Field>
      ))}
      {v.photo_url && <img src={v.photo_url} alt="Foto" className="size-20 rounded-full object-cover" />}
      <Alert text={act.error} />
      <Btn className="w-full" disabled={act.busy} onClick={() => save()}>Salvar</Btn>
      {row.id && <Btn kind="ghost" className="w-full" disabled={act.busy} onClick={() => confirm(row.active ? 'Desativar este cadastro?' : 'Reativar este cadastro?') && save({ active: !row.active })}>{row.active ? 'Desativar' : 'Reativar'}</Btn>}
    </Modal>
  );
}

function History({ client, onClose }: { client: any; onClose: () => void }) {
  const h = useLoad(() => rpc<any[]>('client_history', { client_id: client.id }), [client.id]);
  const act = useAction();
  const [ok, setOk] = useState('');
  const reset = () => {
    const password = prompt('Nova senha do login deste cliente (4 caracteres ou mais):');
    if (password) act.run(async () => { const emails = await rpc<string[]>('reset_client_password', { client_id: client.id, password }); setOk(`Senha redefinida para ${emails.join(', ')}.`); });
  };
  return (
    <Modal title={client.name} onClose={onClose}>
      <Btn kind="ghost" disabled={act.busy} onClick={reset}>Redefinir senha do login do cliente</Btn>
      {ok && <p role="status" className="text-green-700 break-all">{ok}</p>}
      <Alert text={h.error || act.error} />
      {h.data?.map((x, i) => <Card key={i}><div className="flex justify-between"><span>{dateTime(x.at)}</span><b>{brl(Number(x.total))}</b></div><div className="text-sm opacity-70">{x.items}{x.total < 0 && ' (estorno)'}</div></Card>)}
      {h.data && !h.data.length && <Empty>Sem atendimentos ou compras.</Empty>}
    </Modal>
  );
}
