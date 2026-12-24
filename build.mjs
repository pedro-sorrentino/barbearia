// Gera a pasta dist/ (site pronto para publicar).
import { build } from 'esbuild';
import { compile } from 'tailwindcss';
import { cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';

const require = createRequire(import.meta.url);
const env = { ...(await readFile('.env', 'utf8').then((t) => Object.fromEntries(t.split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))).catch(() => ({}))), ...process.env };
// aceita o endereço colado com "/rest/v1/" no final: só o domínio é usado
const raw = (env.SUPABASE_URL ?? '').trim(), key = (env.SUPABASE_ANON_KEY ?? '').trim();
const url = raw && new URL(raw).origin;
if (env.CI && (!url || !key)) throw new Error('Configure as variáveis SUPABASE_URL e SUPABASE_ANON_KEY no GitHub (veja o README).');
if (key.startsWith('sb_secret_') || (key.split('.')[1] && Buffer.from(key.split('.')[1], 'base64').toString().includes('service_role')))
  throw new Error('Você colocou a chave SECRETA. Use a chave pública (publishable ou anon).');

await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
await build({ entryPoints: ['src/main.tsx'], bundle: true, minify: true, outfile: 'dist/app.js', jsx: 'automatic', target: 'safari15',
  define: { __SUPABASE_URL__: JSON.stringify(url), __SUPABASE_KEY__: JSON.stringify(key), 'process.env.NODE_ENV': '"production"' } });

const sources = await Promise.all((await readdir('src')).map((f) => readFile('src/' + f, 'utf8')));
const candidates = [...new Set(sources.join('\n').split(/[\s"'`{}<>;,=]+/))];
const css = await compile(await readFile('src/styles.css', 'utf8'), {
  loadStylesheet: async (id, base) => {
    const file = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : path.resolve(base, id);
    return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') };
  },
});
await writeFile('dist/app.css', css.build(candidates));

const version = createHash('sha256').update(await readFile('dist/app.js')).update(await readFile('dist/app.css')).digest('hex').slice(0, 10);
await writeFile('dist/sw.js', (await readFile('dist/sw.js', 'utf8')).replace('__VERSION__', version));
console.log('dist/ pronta', version);
