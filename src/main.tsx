import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { configured, currentUser, list, setOnLogout, signIn, signOut } from './api';
import { Agenda } from './agenda';
import { Booking, ShareLink } from './booking';
import { Cadastro } from './cadastros';
import { Auditoria, Personalizar, Senha, Usuarios } from './config';
import { Caixa, Relatorios } from './relatorios';
import { Vendas } from './vendas';
import { Alert, App, Btn, Card, Field, Profile, Settings, inputCls, useAction } from './ui';

const DEFAULTS: Settings = { name: 'Barbearia', logo_url: null, primary_color: '#c8102e', secondary_color: '#0b3d91', theme: 'claro' };
// [id, título, permissão, ícone]; 'admin' = só administrador
const SCREENS: [string, string, string, string][] = [
  ['agenda', 'Agenda', 'agenda', '📅'], ['vendas', 'Vendas', 'vendas', '🛍️'], ['clientes', 'Clientes', 'clientes', '👤'], ['caixa', 'Caixa', 'caixa', '💰'],
  ['relatorios', 'Relatórios', 'relatorios', '📊'], ['barbeiros', 'Barbeiros', 'barbeiros', '✂️'], ['servicos', 'Serviços', 'servicos', '💈'], ['produtos', 'Produtos', 'produtos', '📦'],
  ['usuarios', 'Usuários', 'admin', '🔑'], ['personalizar', 'Personalização', 'admin', '🎨'], ['auditoria', 'Auditoria', 'admin', '🧾'],
];

function Login({ settings, onDone }: { settings: Settings; onDone: () => void }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const act = useAction();
  return (
    <form className="mx-auto max-w-sm space-y-4 px-5 pt-16" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      try { await signIn(email.trim(), password); } catch (err: any) { throw new Error(err.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : err.message); }
      onDone();
    }); }}>
      <div className="pole h-3 rounded-full" />
      {settings.logo_url && <img src={settings.logo_url} alt="" className="mx-auto h-24" />}
      <h1 className="text-center text-3xl font-black">{settings.name}</h1>
      <Field label="E-mail"><input type="email" autoComplete="username" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
      <Field label="Senha"><input type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
      <Alert text={act.error} />
      <Btn type="submit" className="w-full" disabled={act.busy}>{act.busy ? 'Entrando…' : 'Entrar'}</Btn>
      <a href="#agendar" className="block py-2 text-center underline">Sou cliente: marcar horário</a>
    </form>
  );
}

// endereço terminado em #agendar abre a página do cliente
const publicPage = location.hash === '#agendar';
addEventListener('hashchange', () => location.reload());

function Root() {
  const [settings, setSettings] = useState(DEFAULTS);
  const [me, setMe] = useState<Profile | null>(null);
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [error, setError] = useState('');
  const [screen, setScreen] = useState('');
  const [online, setOnline] = useState(navigator.onLine);

  const load = useCallback(async () => {
    setError('');
    try {
      const [s] = await list<Settings>('settings');
      if (s) setSettings(s);
      const user = publicPage ? null : currentUser();
      if (user) {
        const [p] = await list<Profile>('profiles', `&id=eq.${user.id}`);
        if (!p?.active) { signOut(); setError('Este usuário não tem acesso ou foi desativado.'); } else setMe(p);
      }
    } catch (e: any) { setError(e.message); }
    setState('ready');
  }, []);

  useEffect(() => {
    setOnLogout(() => { setMe(null); setScreen(''); });
    if (configured) load();
    const update = () => setOnline(navigator.onLine);
    addEventListener('online', update); addEventListener('offline', update);
    return () => { removeEventListener('online', update); removeEventListener('offline', update); };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--p', settings.primary_color);
    root.style.setProperty('--s', settings.secondary_color);
    root.classList.toggle('dark', settings.theme === 'escuro');
    document.title = settings.name;
  }, [settings]);

  if (!configured) return <p className="p-8">Falta configurar o endereço e a chave do Supabase. Veja o arquivo README.</p>;
  if (state === 'loading') return <p className="p-8 text-center">Carregando…</p>;
  if (publicPage) return <Booking settings={settings} />;
  const banner = !online && <p role="alert" className="bg-red-700 text-white text-center p-2 text-sm">Sem internet. Nada será salvo até a conexão voltar.</p>;
  if (!me) return <>{banner}<div className="px-4"><Alert text={error} /></div><Login settings={settings} onDone={load} /></>;

  const can = (p: string) => me.is_admin || me.permissions.includes(p);
  const allowed = SCREENS.filter(([, , p]) => (p === 'admin' ? me.is_admin : can(p)));
  const current = screen || allowed[0]?.[0] || 'mais';
  const title = current === 'mais' ? 'Mais' : current === 'senha' ? 'Trocar senha' : SCREENS.find((s) => s[0] === current)?.[1];

  if (me.must_change_password) return (
    <div className="mx-auto max-w-sm p-5 space-y-4">{banner}<h1 className="text-2xl font-bold">Nova senha</h1><Senha forced done={load} /><Btn kind="ghost" onClick={signOut}>Sair</Btn></div>
  );
  const tabs = allowed.slice(0, 4);
  return (
    <App.Provider value={{ me, settings, reload: load, can }}>
      <header className="sticky top-0 z-20 bg-neutral-950 text-white pt-[env(safe-area-inset-top)] print:static">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
          {settings.logo_url && <img src={settings.logo_url} alt="" className="h-8" />}
          <div><div className="text-xs opacity-70">{settings.name}</div><h1 className="text-xl font-bold">{title}</h1></div>
        </div>
        <div className="pole h-1.5" />
      </header>
      {banner}
      <main className="mx-auto max-w-2xl p-4 pb-28">
        {current === 'agenda' && <Agenda />}
        {current === 'vendas' && <Vendas />}
        {['clientes', 'barbeiros', 'servicos', 'produtos'].includes(current) && <Cadastro key={current} id={current} />}
        {current === 'caixa' && <Caixa />}
        {current === 'relatorios' && <Relatorios />}
        {current === 'usuarios' && <Usuarios />}
        {current === 'personalizar' && <Personalizar />}
        {current === 'auditoria' && <Auditoria />}
        {current === 'senha' && <Card><Senha done={() => { alert('Senha alterada. Entre novamente.'); signOut(); }} /></Card>}
        {current === 'mais' && (
          <div className="space-y-2">
            {allowed.slice(4).map(([id, label, , icon]) => <Btn key={id} kind="ghost" className="w-full text-left" onClick={() => setScreen(id)}>{icon} {label}</Btn>)}
            {can('agenda') && <ShareLink />}
            <Btn kind="ghost" className="w-full text-left" onClick={() => setScreen('senha')}>🔒 Trocar minha senha</Btn>
            <Btn kind="ghost" className="w-full text-left" onClick={signOut}>🚪 Sair ({me.name})</Btn>
          </div>
        )}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 bg-white/95 dark:bg-neutral-900/95 border-t border-black/10 dark:border-white/10 pb-[env(safe-area-inset-bottom)] print:hidden">
        <div className="mx-auto flex max-w-2xl">
          {[...tabs, ['mais', 'Mais', '', '☰'] as [string, string, string, string]].map(([id, label, , icon]) => {
            const active = current === id || (id === 'mais' && !tabs.some((t) => t[0] === current));
            return <button type="button" key={id} onClick={() => setScreen(id)} aria-current={active} className={`flex-1 py-2 text-xs ${active ? 'text-primary font-bold' : 'opacity-60'}`}><div className="text-xl">{icon}</div>{label}</button>;
          })}
        </div>
      </nav>
    </App.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js');
