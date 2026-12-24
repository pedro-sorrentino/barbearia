import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { METHODS, brl, cents, phone } from './lib';

export type Profile = { id: string; name: string; email: string; is_admin: boolean; active: boolean; must_change_password: boolean; permissions: string[] };
export type Settings = { name: string; logo_url: string | null; primary_color: string; secondary_color: string; theme: string;
  booking_enabled?: boolean; open_time?: string; close_time?: string; break_start?: string | null; break_end?: string | null; open_days?: number[]; slot_minutes?: number };
export const App = createContext<{ me: Profile; settings: Settings; reload: () => Promise<void>; can: (p: string) => boolean }>(null!);
export const useApp = () => useContext(App);

export function useLoad<T>(fn: () => Promise<T>, deps: any[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    fn().then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [...deps, tick]);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** Executa uma ação, bloqueando cliques repetidos e mostrando o erro. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const Alert = ({ text }: { text: string }) => text ? <p role="alert" className="rounded-xl bg-red-600 text-white px-4 py-3 text-sm">{text}</p> : null;

export function Btn({ kind = 'primary', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'ghost' }) {
  const styles = { primary: 'bg-primary text-white', secondary: 'bg-secondary text-white', ghost: 'bg-black/5 dark:bg-white/10' };
  return <button type="button" {...p} className={`min-h-11 rounded-xl px-4 font-semibold active:scale-95 disabled:opacity-40 ${styles[kind]} ${className}`} />;
}
export const inputCls = 'w-full min-h-11 rounded-xl border border-black/15 dark:border-white/20 bg-white dark:bg-neutral-800 px-3 text-base';
export const PhoneInput = ({ value, onChange, ...p }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) =>
  <input {...p} className={inputCls} type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="(00) 00000-0000" value={phone(value)} onChange={(e) => onChange(phone(e.target.value))} />;
export const Field = ({ label, children }: { label: string; children: React.ReactElement<any> }) =>
  <label className="block space-y-1"><span className="text-sm opacity-70">{label}</span>{React.cloneElement(children, { 'aria-label': label })}</label>;
export const Card = ({ className = '', ...p }: React.HTMLAttributes<HTMLDivElement>) =>
  <div {...p} className={`rounded-2xl bg-white dark:bg-neutral-900 p-4 shadow-sm ${className}`} />;
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-8 text-center opacity-60">{children}</p>;

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-30 flex items-end sm:items-center justify-center bg-black/50">
      <div role="dialog" aria-label={title} className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-neutral-100 dark:bg-neutral-950 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-xl font-bold">{title}</h2><Btn kind="ghost" onClick={onClose}>Fechar</Btn></div>
        {children}
      </div>
    </div>
  );
}

export type Pay = { method: string; amount: string };
export const paymentsOk = (pays: Pay[], totalCents: number) =>
  totalCents === 0 || (pays.reduce((s, p) => s + cents(p.amount), 0) === totalCents);
export const paymentsBody = (pays: Pay[]) => pays.filter((p) => cents(p.amount) > 0).map((p) => ({ method: p.method, amount: cents(p.amount) / 100 }));

export function Payments({ pays, onChange, total }: { pays: Pay[]; onChange: (p: Pay[]) => void; total: number }) {
  const rest = total - pays.reduce((s, p) => s + cents(p.amount), 0);
  const set = (i: number, patch: Partial<Pay>) => onChange(pays.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="space-y-2">
      <span className="text-sm opacity-70">Pagamento</span>
      {pays.map((p, i) => (
        <div key={i} className="flex gap-2">
          <select aria-label="Forma de pagamento" className={inputCls} value={p.method} onChange={(e) => set(i, { method: e.target.value })}>
            {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input aria-label="Valor pago" className={inputCls} inputMode="decimal" placeholder="0,00" value={p.amount} onChange={(e) => set(i, { amount: e.target.value })} />
          {pays.length > 1 && <Btn kind="ghost" aria-label="Remover pagamento" onClick={() => onChange(pays.filter((_, j) => j !== i))}>✕</Btn>}
        </div>
      ))}
      <div className="flex gap-2">
        <Btn kind="ghost" onClick={() => onChange([...pays, { method: 'dinheiro', amount: rest > 0 ? (rest / 100).toFixed(2) : '' }])}>+ Dividir</Btn>
        {rest !== 0 && <Btn kind="ghost" onClick={() => set(pays.length - 1, { amount: ((cents(pays[pays.length - 1].amount) + rest) / 100).toFixed(2) })}>Preencher restante</Btn>}
      </div>
      {rest !== 0 && <p className="text-sm text-red-600">{rest > 0 ? 'Falta' : 'Sobra'} {brl(Math.abs(rest) / 100)}</p>}
    </div>
  );
}
