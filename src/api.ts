// Cliente mínimo das APIs do Supabase (login, dados, funções e imagens).
declare const __SUPABASE_URL__: string;
declare const __SUPABASE_KEY__: string;
export const URL_ = __SUPABASE_URL__.replace(/\/$/, '');
const KEY = __SUPABASE_KEY__;
export const configured = !!(URL_ && KEY);

type Session = { access_token: string; refresh_token: string; expires_at: number; user: { id: string; email: string } };
const read = (): Session | null => { try { return JSON.parse(localStorage.getItem('sessao') || 'null'); } catch { return null; } };
let session = read();
let onLogout = () => {};
export const setOnLogout = (f: () => void) => { onLogout = f; };
export const currentUser = () => session?.user ?? null;

function save(s: any) {
  session = s && { ...s, expires_at: Date.now() + s.expires_in * 1000 };
  try { session ? localStorage.setItem('sessao', JSON.stringify(session)) : localStorage.removeItem('sessao'); } catch { /* modo privado */ }
}

async function http(path: string, init: RequestInit & { headers?: Record<string, string> } = {}, token?: string) {
  let r: Response;
  try {
    r = await fetch(URL_ + path, { ...init, headers: { apikey: KEY, ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers } });
  } catch {
    throw new Error(init.method && init.method !== 'GET'
      ? 'Sem conexão com o servidor. A operação NÃO foi confirmada; confira antes de repetir.'
      : 'Sem conexão com o servidor.');
  }
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* resposta não-JSON */ }
  if (!r.ok) {
    if (data?.code === '23505') throw new Error('Já existe um cadastro com esse telefone ou código.');
    if (data?.code === '42501') throw new Error('Sem permissão para esta operação.');
    throw new Error(data?.error_description || data?.error || data?.msg || data?.message || `Erro ${r.status}`);
  }
  return data;
}

const json = (body: unknown, method = 'POST', extra: Record<string, string> = {}) =>
  ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...extra } });

export async function signIn(email: string, password: string) {
  save(await http('/auth/v1/token?grant_type=password', json({ email, password })));
}
export function signOut() { save(null); onLogout(); }

let refreshing: Promise<void> | null = null;
async function token() {
  if (!session) throw new Error('Entre novamente.');
  if (Date.now() > session.expires_at - 60_000) {
    refreshing ??= http('/auth/v1/token?grant_type=refresh_token', json({ refresh_token: session.refresh_token }))
      .then(save)
      .catch((e) => { if (!String(e.message).startsWith('Sem conexão')) signOut(); throw e; })
      .finally(() => { refreshing = null; });
    await refreshing;
  }
  return session!.access_token;
}

export async function list<T = any>(table: string, query = ''): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const t = session ? await token() : undefined;
    const page: T[] = await http(`/rest/v1/${table}?select=*${query}&offset=${offset}&limit=1000`, {}, t);
    all.push(...page);
    if (page.length < 1000) return all;
  }
}
/** Só os registros mais recentes (auditoria). */
export const latest = async (table: string, query: string, limit: number) => http(`/rest/v1/${table}?select=*${query}&limit=${limit}`, {}, await token());
export async function saveRow(table: string, row: any, id?: any) {
  const t = await token();
  const data = await http(`/rest/v1/${table}${id != null ? `?id=eq.${id}` : ''}`,
    json(row, id != null ? 'PATCH' : 'POST', { prefer: 'return=representation' }), t);
  if (!data?.length) throw new Error('Nada foi salvo: verifique sua permissão.');
  return data[0];
}
export const rpc = async <T = any>(name: string, p: unknown): Promise<T> => http(`/rest/v1/rpc/${name}`, json({ p }), await token());
/** Chamada da página pública (sem login). */
export const publicRpc = async <T = any>(name: string, p: unknown): Promise<T> => http(`/rest/v1/rpc/${name}`, json({ p }));
export const usersFn = async (body: unknown) => http('/functions/v1/users', json(body), await token());

export async function upload(file: File): Promise<string> {
  if (file.size > 3_000_000) throw new Error('A imagem deve ter no máximo 3 MB.');
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const path = `${crypto.randomUUID()}.${ext}`;
  await http(`/storage/v1/object/imagens/${path}`, { method: 'POST', body: file, headers: { 'content-type': file.type } }, await token());
  return `${URL_}/storage/v1/object/public/imagens/${path}`;
}
