// Supabase simulado para testes: mesmas URLs, dados no PostgreSQL real (com RLS), função "users" verdadeira.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const lit = (v: any): string => v === null || v === undefined ? 'null'
  : `'${(Array.isArray(v) ? `{${v.map((x) => `"${x}"`).join(',')}}` : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`;
const ident = (s: string) => { if (!/^\w+$/.test(s)) throw new Error('nome inválido'); return s; };

function sql(query: string, role = 'postgres', uid = ''): Promise<string> {
  const script = `set request.jwt.claim.sub = ${lit(uid)};\nset role ${role};\n${query};`;
  return new Promise((ok, fail) => {
    const p = execFile('psql', ['-qtA', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', '/tmp', '-p', '5499', '-U', 'postgres'], { maxBuffer: 1e8 }, (err, out, se) => {
      if (!err) return ok(out.split('\n').filter((l) => l !== '' && l !== uid).join('\n'));
      const m = se.match(/ERROR:\s+(\w{5}):\s+(.*)/);
      fail(Object.assign(new Error(m?.[2] ?? se), { code: m?.[1] }));
    });
    p.stdin!.end(script);
  });
}

const tokens = new Map<string, string>(), files = new Map<string, { type: string; body: Buffer }>();
const session = (id: string, email: string) => { const t = randomUUID(); tokens.set(t, id); return { access_token: t, refresh_token: id, expires_in: 3600, user: { id, email } }; };
let usersHandler: (r: Request) => Promise<Response>;

async function api(method: string, url: URL, headers: any, raw: Buffer): Promise<[number, any, string?]> {
  const bearer = String(headers.authorization ?? '').replace('Bearer ', '');
  const service = bearer === 'service';
  const uid = tokens.get(bearer) ?? '';
  const role = service ? 'service_role' : uid ? 'authenticated' : 'anon';
  const p = url.pathname;
  const body = () => JSON.parse(raw.toString() || '{}');
  if (p === '/auth/v1/token') {
    const b = body();
    const where = url.searchParams.get('grant_type') === 'password' ? `email = ${lit(b.email)} and password = ${lit(b.password)}` : `id = ${lit(b.refresh_token)}`;
    const row = await sql(`select id||' '||email from auth.users where ${where}`);
    return row ? [200, session(...(row.split(' ') as [string, string]))] : [400, { error_description: 'Invalid login credentials' }];
  }
  if (p === '/auth/v1/user') return uid ? [200, { id: uid }] : [401, {}];
  if (p.startsWith('/auth/v1/admin/users') && service) {
    const id = p.split('/')[5];
    if (method === 'POST') { const b = body(); const nid = randomUUID(); await sql(`insert into auth.users values (${lit(nid)}, ${lit(b.email)}, ${lit(b.password)})`); return [200, { id: nid }]; }
    if (method === 'PUT') await sql(`update auth.users set password = ${lit(body().password)} where id = ${lit(id)}`);
    if (method === 'DELETE') await sql(`delete from auth.users where id = ${lit(id)}`);
    return [200, {}];
  }
  if (p === '/functions/v1/users') {
    const r = await usersHandler(new Request('http://x' + p, { method, headers: { authorization: headers.authorization ?? '' }, body: raw }));
    return [r.status, await r.json()];
  }
  if (p.startsWith('/storage/v1/object/public/')) { const f = files.get(p.replace('/public', '')); return f ? [200, f.body, f.type] : [404, {}]; }
  if (p.startsWith('/storage/v1/object/')) {
    await sql(`insert into storage.objects values ('imagens', ${lit(p)})`, role, uid);
    files.set(p, { type: headers['content-type'], body: raw }); return [200, {}];
  }
  if (p.startsWith('/rest/v1/rpc/')) {
    const out = await sql(`select to_jsonb(${ident(p.split('/')[4])}(${lit(body().p)}::jsonb))`, role, uid);
    return [200, out ? JSON.parse(out) : null];
  }
  const table = ident(p.split('/')[3]);
  const filters = [...url.searchParams].filter(([k]) => !['select', 'order', 'offset', 'limit'].includes(k)).map(([k, v]) => `${ident(k)} = ${lit(v.replace(/^eq\./, ''))}`);
  const where = filters.length ? `where ${filters.join(' and ')}` : '';
  if (method === 'GET') {
    const [col, dir] = (url.searchParams.get('order') ?? '').split('.');
    const inner = `select * from ${table} ${where} ${col ? `order by ${ident(col)} ${dir === 'desc' ? 'desc' : ''}` : ''} limit ${Number(url.searchParams.get('limit') ?? 1000)} offset ${Number(url.searchParams.get('offset') ?? 0)}`;
    return [200, JSON.parse(await sql(`select coalesce(json_agg(t), '[]') from (${inner}) t`, role, uid))];
  }
  const b = body(), cols = Object.keys(b).map(ident);
  const rec = `json_populate_record(null::${table}, ${lit(JSON.stringify(b))})`;
  const q = method === 'POST'
    ? `with w as (insert into ${table} (${cols}) select ${cols} from ${rec} returning *)`
    : `with w as (update ${table} set (${cols}) = row(${cols.map((c) => `r.${c}`)}) from ${rec} r ${where.replace(/where (\w+)/, `where ${table}.$1`)} returning ${table}.*)`;
  return [200, JSON.parse(await sql(`${q} select coalesce(json_agg(w), '[]') from w`, role, uid))];
}

const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://localhost:5600');
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  try {
    if (/^\/(auth|rest|functions|storage)\//.test(url.pathname)) {
      const [status, data, type] = await api(req.method!, url, req.headers, Buffer.concat(chunks));
      res.writeHead(status, { 'content-type': type ?? 'application/json' }); return res.end(type ? data : JSON.stringify(data));
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1).replace(/\.\./g, '');
    const file = await readFile('dist/' + name);
    res.writeHead(200, { 'content-type': types[name.split('.').pop()!] ?? 'text/plain' }); res.end(file);
  } catch (e: any) {
    res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code: e.code, message: e.message }));
  }
});

export async function start() {
  (globalThis as any).Deno = { env: { get: (k: string) => (k === 'SUPABASE_URL' ? 'http://localhost:5600' : 'service') }, serve: (h: any) => { usersHandler = h; } };
  await import('../supabase/functions/users/index.ts');
  await new Promise<void>((r) => server.listen(5600, r));
  return { sql, close: () => server.close() };
}
