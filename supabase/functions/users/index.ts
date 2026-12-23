// Edge Function "users": única parte que usa a chave administrativa (fica só no Supabase).
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

class Fail extends Error {}

async function admin(path: string, method: string, body?: unknown) {
  const r = await fetch(URL_ + path, {
    method,
    headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json', prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Fail(data?.msg || data?.message || 'Falha no servidor');
  return data;
}
const checkPassword = (p: unknown) => {
  if (typeof p !== 'string' || p.length < 8) throw new Fail('A senha precisa ter pelo menos 8 caracteres');
  return p;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const who = await fetch(URL_ + '/auth/v1/user', {
      headers: { apikey: SERVICE, authorization: req.headers.get('authorization') ?? '' },
    });
    if (!who.ok) return reply(401, { error: 'Sessão inválida. Entre novamente.' });
    const user = await who.json();
    const [me] = await admin(`/rest/v1/profiles?select=*&id=eq.${user.id}`, 'GET');
    if (!me?.active) return reply(403, { error: 'Usuário desativado' });
    const b = await req.json();

    if (b.action === 'change_password') {
      const password = checkPassword(b.password);
      const same = await fetch(URL_ + '/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: SERVICE, 'content-type': 'application/json' },
        body: JSON.stringify({ email: me.email, password }),
      });
      if (same.ok) throw new Fail('A nova senha deve ser diferente da atual');
      await admin(`/auth/v1/admin/users/${me.id}`, 'PUT', { password });
      await admin(`/rest/v1/profiles?id=eq.${me.id}`, 'PATCH', { must_change_password: false });
      return reply(200, { ok: true });
    }

    if (!me.is_admin || me.must_change_password) return reply(403, { error: 'Apenas o administrador' });
    const fields = {
      name: String(b.name ?? '').trim(),
      is_admin: !!b.is_admin,
      permissions: Array.isArray(b.permissions) ? b.permissions : [],
    };
    if (b.action === 'create') {
      if (!fields.name || !b.email) throw new Fail('Informe nome e e-mail');
      const password = checkPassword(b.password);
      const u = await admin('/auth/v1/admin/users', 'POST', { email: b.email, password, email_confirm: true });
      try {
        await admin('/rest/v1/profiles', 'POST', { id: u.id, email: b.email, ...fields });
      } catch (e) {
        await admin(`/auth/v1/admin/users/${u.id}`, 'DELETE');
        throw e;
      }
    } else if (b.action === 'update') {
      if (!fields.name) throw new Fail('Informe o nome');
      if (b.id === me.id && (!fields.is_admin || b.active === false)) throw new Fail('Você não pode remover o próprio acesso');
      await admin(`/rest/v1/profiles?id=eq.${encodeURIComponent(b.id)}`, 'PATCH', { ...fields, active: b.active !== false });
    } else if (b.action === 'reset_password') {
      if (b.id === me.id) throw new Fail('Use "Trocar minha senha"');
      const password = checkPassword(b.password);
      const id = encodeURIComponent(b.id);
      await admin(`/rest/v1/profiles?id=eq.${id}`, 'PATCH', { must_change_password: true });
      await admin(`/auth/v1/admin/users/${id}`, 'PUT', { password });
    } else throw new Fail('Ação desconhecida');
    return reply(200, { ok: true });
  } catch (e) {
    return reply(400, { error: e instanceof Fail ? e.message : 'Erro inesperado' });
  }
});
