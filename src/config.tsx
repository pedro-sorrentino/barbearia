import React, { useState } from 'react';
import { latest, list, saveRow, upload, usersFn } from './api';
import { WEEKDAYS } from './lib';
import { Alert, Btn, Card, Field, Modal, Profile, inputCls, useAction, useApp, useLoad } from './ui';

export const PERMS: Record<string, string> = {
  agenda: 'Agenda e encaixes', finalizar: 'Finalizar atendimentos', vendas: 'Vender produtos', clientes: 'Cadastro de clientes', barbeiros: 'Cadastro de barbeiros',
  servicos: 'Cadastro de serviços', produtos: 'Produtos e estoque', alterar_valores: 'Alterar preços e dar desconto', relatorios: 'Relatórios', caixa: 'Fechamento de caixa', estornar: 'Estornar lançamentos',
};

export function Senha({ forced, done }: { forced?: boolean; done: () => void }) {
  const [a, setA] = useState(''), [b, setB] = useState('');
  const act = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act.run(async () => {
      if (a.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      if (a !== b) throw new Error('As senhas não são iguais.');
      await usersFn({ action: 'change_password', password: a });
      done();
    });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      {forced && <p>Por segurança, troque a senha inicial antes de continuar.</p>}
      <Field label="Nova senha (mínimo 8 caracteres)"><input type="password" autoComplete="new-password" className={inputCls} value={a} onChange={(e) => setA(e.target.value)} /></Field>
      <Field label="Repita a nova senha"><input type="password" autoComplete="new-password" className={inputCls} value={b} onChange={(e) => setB(e.target.value)} /></Field>
      <Alert text={act.error} />
      <Btn type="submit" className="w-full" disabled={act.busy}>Salvar senha</Btn>
    </form>
  );
}

export function Usuarios() {
  const users = useLoad(() => list<Profile>('profiles', '&order=name'), []);
  const [edit, setEdit] = useState<Partial<Profile> | null>(null);
  return (
    <div className="space-y-3">
      <Btn className="w-full" onClick={() => setEdit({ permissions: ['agenda', 'finalizar', 'vendas'], active: true })}>+ Novo funcionário</Btn>
      <Alert text={users.error} />
      {users.data?.map((u) => (
        <button type="button" key={u.id} className="block w-full text-left" onClick={() => setEdit(u)}>
          <Card><div className="font-semibold">{u.name}{u.is_admin && ' · administrador'}</div><div className="text-sm opacity-70">{u.email}{!u.active && ' · desativado'}{u.must_change_password && ' · senha inicial'}</div></Card>
        </button>
      ))}
      {edit && <UserForm u={edit} onClose={() => { setEdit(null); users.reload(); }} />}
    </div>
  );
}

function UserForm({ u, onClose }: { u: Partial<Profile>; onClose: () => void }) {
  const { me } = useApp();
  const [v, setV] = useState({ name: u.name ?? '', email: u.email ?? '', password: '', is_admin: !!u.is_admin, permissions: u.permissions ?? [], active: u.active !== false });
  const [ok, setOk] = useState('');
  const act = useAction();
  const check = (label: string, checked: boolean, toggle: () => void) =>
    <label key={label} className="flex items-center gap-2 min-h-10"><input type="checkbox" className="size-5" checked={checked} onChange={toggle} />{label}</label>;
  return (
    <Modal title={u.id ? 'Editar usuário' : 'Novo funcionário'} onClose={onClose}>
      <Field label="Nome"><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label="E-mail (usado no login)"><input type="email" className={inputCls} disabled={!!u.id} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
      {u.id !== me.id && <Field label={u.id ? 'Nova senha provisória (para redefinir)' : 'Senha provisória'}><input type="text" autoComplete="off" className={inputCls} value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>}
      {check('Administrador (acesso total)', v.is_admin, () => setV({ ...v, is_admin: !v.is_admin }))}
      {!v.is_admin && <Card>{Object.entries(PERMS).map(([k, label]) => check(label, v.permissions.includes(k), () =>
        setV({ ...v, permissions: v.permissions.includes(k) ? v.permissions.filter((p) => p !== k) : [...v.permissions, k] })))}</Card>}
      {u.id && u.id !== me.id && check('Acesso ativo', v.active, () => setV({ ...v, active: !v.active }))}
      <Alert text={act.error} />
      {ok && <p role="status" className="text-green-700">{ok}</p>}
      <Btn className="w-full" disabled={act.busy} onClick={() => act.run(async () => { await usersFn({ ...v, action: u.id ? 'update' : 'create', id: u.id }); onClose(); })}>Salvar</Btn>
      {u.id && u.id !== me.id && <Btn kind="ghost" className="w-full" disabled={act.busy} onClick={() => act.run(async () => {
        await usersFn({ action: 'reset_password', id: u.id, password: v.password }); setOk('Senha redefinida. A troca será exigida no próximo acesso.');
      })}>Redefinir senha</Btn>}
    </Modal>
  );
}

export function Personalizar() {
  const { settings, reload } = useApp();
  const [v, setV] = useState(settings);
  const [ok, setOk] = useState('');
  const act = useAction();
  return (
    <Card className="space-y-3">
      <Field label="Nome da barbearia"><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label="Logotipo"><input type="file" accept="image/png,image/jpeg,image/webp" className={inputCls} onChange={(e) => { const f = e.target.files?.[0]; if (f) act.run(async () => { const url = await upload(f); setV((o) => ({ ...o, logo_url: url })); }); }} /></Field>
      {v.logo_url && <img src={v.logo_url} alt="Logotipo" className="h-20" />}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Cor principal"><input type="color" className={inputCls} value={v.primary_color} onChange={(e) => setV({ ...v, primary_color: e.target.value })} /></Field>
        <Field label="Cor secundária"><input type="color" className={inputCls} value={v.secondary_color} onChange={(e) => setV({ ...v, secondary_color: e.target.value })} /></Field>
      </div>
      <Field label="Tema"><select className={inputCls} value={v.theme} onChange={(e) => setV({ ...v, theme: e.target.value })}><option value="claro">Claro</option><option value="escuro">Escuro</option></select></Field>
      {v.open_days && <>
        <h3 className="pt-2 font-bold">Agendamento pelo cliente</h3>
        <label className="flex items-center gap-2 min-h-10"><input type="checkbox" className="size-5" checked={!!v.booking_enabled} onChange={(e) => setV({ ...v, booking_enabled: e.target.checked })} />Aceitar agendamentos pelo link</label>
        <div className="grid grid-cols-2 gap-2">
          {([['open_time', 'Abre às'], ['close_time', 'Fecha às'], ['break_start', 'Início do intervalo'], ['break_end', 'Fim do intervalo']] as const).map(([k, l]) =>
            <Field key={k} label={l}><input type="time" className={inputCls} value={(v[k] ?? '').slice(0, 5)} onChange={(e) => setV({ ...v, [k]: e.target.value || (k.startsWith('break') ? null : v[k]) })} /></Field>)}
        </div>
        <div>
          <span className="text-sm opacity-70">Dias de atendimento</span>
          <div className="grid grid-cols-4 gap-1">
            {WEEKDAYS.map((d, i) => <Btn key={d} kind={v.open_days!.includes(i) ? 'secondary' : 'ghost'} aria-pressed={v.open_days!.includes(i)}
              onClick={() => setV({ ...v, open_days: v.open_days!.includes(i) ? v.open_days!.filter((x) => x !== i) : [...v.open_days!, i] })}>{d.slice(0, 3)}</Btn>)}
          </div>
        </div>
      </>}
      <Alert text={act.error} />
      {ok && <p role="status" className="text-green-700">{ok}</p>}
      <Btn className="w-full" disabled={act.busy} onClick={() => act.run(async () => { await saveRow('settings', v, 1); await reload(); setOk('Salvo.'); })}>Salvar</Btn>
    </Card>
  );
}

export function Auditoria() {
  const log = useLoad(async () => {
    const [rows, users] = await Promise.all([latest('audit_log', '&order=id.desc', 200), list<Profile>('profiles')]);
    return { rows: rows as any[], names: Object.fromEntries(users.map((u) => [u.id, u.name])) };
  }, []);
  return (
    <div className="space-y-2">
      <Alert text={log.error} />
      {log.data?.rows.map((r) => (
        <Card key={r.id}><details><summary>{new Date(r.at).toLocaleString('pt-BR')} · {log.data!.names[r.user_id] ?? 'sistema'} · {r.action} em {r.entity}</summary>
          <pre className="text-xs overflow-x-auto">{JSON.stringify(r.data, null, 1)}</pre></details></Card>
      ))}
    </div>
  );
}
