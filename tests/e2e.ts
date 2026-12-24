// Percorre o app num navegador com tela de iPhone. Uso: npm run test:e2e
import { createRequire } from 'node:module';
import { start } from './server';
const { chromium } = createRequire(import.meta.url)('playwright');

const srv = await start();
await srv.sql(`insert into auth.users values ('00000000-0000-0000-0000-00000000000a','dono@teste.com','inicial123'); select bootstrap_admin('dono@teste.com')`);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(8000);
const errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push(e.message));
page.on('dialog', (d: any) => d.accept(d.type() === 'prompt' ? 'lançado errado' : undefined));

const btn = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const field = (label: string) => page.getByLabel(label, { exact: true });
const see = (t: string | RegExp) => page.getByText(t).first().waitFor();
const step = async (label: string, fn: () => Promise<unknown>) => {
  try { await fn(); console.log('OK', label); }
  catch (e: any) { await page.screenshot({ path: '/tmp/falha.png', fullPage: true }); console.log('FALHOU', label, e.message.split('\n').slice(0, 6).join(' | ')); await browser.close(); process.exit(1); }
};
const shot = (n: string) => page.screenshot({ path: `/tmp/${n}.png` });
const tab = (name: string) => page.locator('nav').getByRole('button', { name: new RegExp(name) }).click();
const more = async (name: string) => { await tab('Mais'); await btn(new RegExp(name)).click(); };
const login = async (email: string, pw: string) => { await field('E-mail').fill(email); await field('Senha').fill(pw); await btn('Entrar').click(); };
const newPassword = async (pw: string) => { await field('Nova senha (mínimo 8 caracteres)').fill(pw); await field('Repita a nova senha').fill(pw); await btn('Salvar senha').click(); };
const save = async () => { await btn('Salvar').click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); };

await page.goto('http://localhost:5600/');
await step('senha errada é recusada', async () => { await login('dono@teste.com', 'errada'); await see('E-mail ou senha incorretos.'); });
await step('exige troca da senha inicial', async () => { await login('dono@teste.com', 'inicial123'); await see('troque a senha inicial'); await newPassword('inicial123'); await see('deve ser diferente'); });
await step('troca a senha e entra', async () => { await newPassword('NovaSenha#1'); await see('Nenhum atendimento neste dia.'); });

await step('cadastra barbeiro', async () => { await more('Barbeiros'); await btn('+ Novo').click(); await field('Nome').fill('Carlos'); await save(); await see('Carlos'); });
await step('cadastra serviços', async () => {
  await more('Serviços');
  for (const [n, p, d] of [['Corte', '40,00', '30'], ['Barba', '30', '20']]) {
    await btn('+ Novo').click(); await field('Nome').fill(n); await field('Preço (R$)').fill(p); await field('Duração (minutos)').fill(d); await save(); await see(n);
  }
});
await step('cadastra produto', async () => {
  await more('Produtos'); await btn('+ Novo').click(); await field('Descrição').fill('Pomada'); await field('Código').fill('P1'); await field('Preço (R$)').fill('35');
  await field('Estoque').fill('3'); await field('Estoque mínimo').fill('1'); await save(); await see(/estoque 3/);
});
await step('cadastra cliente e bloqueia telefone repetido', async () => {
  await tab('Clientes'); await btn('+ Novo').click(); await field('Nome').fill('João'); await field('Celular').fill('(11) 98888-7777'); await save();
  await btn('+ Novo').click(); await field('Nome').fill('Outro'); await field('Celular').fill('11988887777'); await btn('Salvar').click(); await see('Já existe um cadastro'); await btn('Fechar').click();
});
await step('envia logotipo e muda o nome', async () => {
  await more('Personalização'); await field('Nome da barbearia').fill('Navalha de Ouro');
  await field('Logotipo').setInputFiles('public/icon-192.png'); await page.getByAltText('Logotipo').waitFor(); await btn('Salvar').click(); await see('Salvo.');
});

const book = async (hour: string) => {
  await btn('+ Agendar').click(); const c = await field('Cliente').locator('option', { hasText: 'João' }).getAttribute('value'); await field('Cliente').selectOption(c);
  await field('Barbeiro').selectOption({ label: 'Carlos' }); await field('Horário').fill(hour); await page.getByRole('checkbox', { name: /Corte/ }).check();
};
await step('agenda e calcula duração e valor', async () => { await tab('Agenda'); await book('10:00'); await see(/Duração: 30 min · Total: R\$\s40,00/); await save(); await see(/10:00–10:30 · João/); });
await step('impede conflito', async () => { await book('10:15'); await btn('Salvar').click(); await see(/Conflito/); await btn('Fechar').click(); });
await shot('agenda');
await step('visões semana e horários', async () => { await btn('Semana').click(); await see(/10:00–10:30/); await btn('Horários').click(); await see('Livre — tocar para agendar'); await btn('Dia').click(); });
await step('remarca', async () => { await btn(/10:00–10:30/).click(); await btn('Editar / remarcar').click(); await field('Horário').fill('11:00'); await save(); await see(/11:00–11:30/); });
await step('finaliza com serviço extra, desconto e pagamento dividido', async () => {
  await btn(/11:00–11:30/).click(); await btn('Finalizar atendimento').click(); await page.getByRole('checkbox', { name: /Barba/ }).check();
  await field('Desconto (R$)').fill('10'); await see(/Total: R\$\s60,00/);
  await field('Valor pago').fill('20'); await btn('+ Dividir').click(); await shot('finalizar'); await btn('Confirmar pagamento').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' }); await see('Concluído');
});
await step('encaixe com cliente rápido, finalizado na hora', async () => {
  await btn('Encaixe').click(); await btn('+ Cliente rápido').click(); await field('Nome do novo cliente').fill('Pedro'); await field('Celular').fill('11977776666'); await btn('Salvar cliente').click();
  await btn('+ Cliente rápido').waitFor(); await field('Barbeiro').selectOption({ label: 'Carlos' }); await page.getByRole('checkbox', { name: /Corte/ }).check();
  await btn('Finalizar agora').click(); await btn('Confirmar pagamento').click(); await page.getByRole('dialog').waitFor({ state: 'detached' });
});
await step('vende produto e baixa estoque', async () => {
  await tab('Vendas'); await btn('Adicionar Pomada').click(); await btn('Adicionar Pomada').click(); await see(/Total: R\$\s70,00/); await shot('vendas');
  await btn('Finalizar venda').click(); await see(/registrada/); await see(/estoque 1/);
});
await step('bloqueia estoque negativo sem autorização', async () => {
  await btn('Adicionar Pomada').click(); await btn('Adicionar Pomada').click(); await btn('Finalizar venda').click(); await see(/Estoque insuficiente/); await btn('Tirar Pomada').click(); await btn('Tirar Pomada').click();
});
await step('relatório soma serviços e produtos; filtra por pagamento', async () => {
  await more('Relatórios'); await see(/R\$\s170,00/); await shot('relatorio');
  await field('Categoria').selectOption('produto'); await page.getByText(/^R\$\s70,00$/).first().waitFor(); await field('Categoria').selectOption('');
  const [dl] = await Promise.all([page.waitForEvent('download'), btn('Excel (CSV)').click()]); if (!dl.suggestedFilename().endsWith('.csv')) throw new Error('sem CSV');
});
await step('fecha o caixa e estorna sem alterar o fechamento', async () => {
  await tab('Caixa'); await see(/R\$\s170,00/); await btn('Fechar caixa').click(); await see(/Fechado por Administrador/);
  await page.getByRole('button', { name: 'Estornar' }).first().click(); await see('Estornado'); await see(/motivo: lançado errado/); await shot('caixa');
});
await step('cria funcionário com permissões limitadas', async () => {
  await more('Usuários'); await btn('+ Novo funcionário').click(); await field('Nome').fill('Ana'); await field('E-mail (usado no login)').fill('ana@teste.com'); await field('Senha provisória').fill('provisoria1'); await save(); await see('Ana');
});
await step('auditoria lista as operações', async () => { await more('Auditoria'); await see(/em operations/); });
await step('funcionário troca a senha e vê só o permitido', async () => {
  await more('Sair'); await login('ana@teste.com', 'provisoria1'); await newPassword('SenhaDaAna1'); await see('Novo agendamento'.replace('Novo agendamento', '+ Agendar'));
  await tab('Mais'); if (await btn(/Usuários|Relatórios|Personalização|Caixa/).count()) throw new Error('menu indevido');
});
await step('cliente agenda pelo link, sem login', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const c = await ctx.newPage(); c.setDefaultTimeout(8000);
  c.on('pageerror', (e: Error) => errors.push(e.message));
  await c.goto('http://localhost:5600/#agendar'); await c.getByLabel('Seu nome').fill('Marcos'); await c.getByLabel('Celular com DDD').fill('(11) 95555-4444');
  await c.getByRole('button', { name: 'Carlos' }).click(); await c.getByRole('checkbox', { name: /Corte.*40,00/ }).check();
  const day = await c.getByLabel('Dia').locator('option').nth(2).getAttribute('value'); await c.getByLabel('Dia').selectOption(day);
  await c.getByRole('button', { name: '10:00', exact: true }).click(); await c.screenshot({ path: '/tmp/cliente.png', fullPage: true });
  await c.getByRole('button', { name: 'Confirmar agendamento' }).click(); await c.getByText('Horário marcado!').waitFor();
  await c.getByRole('button', { name: 'Marcar outro horário' }).click(); await c.getByRole('button', { name: '10:30', exact: true }).waitFor();
  if (await c.getByRole('button', { name: '10:00', exact: true }).count()) throw new Error('horário ocupado continua aparecendo');
  await ctx.close();
  await tab('Agenda'); await field('Data').fill(day); await see(/pelo link \(Marcos\)/);
});
await step('telefone ganha parênteses ao digitar', async () => {
  await tab('Mais'); await more('Sair'); await login('dono@teste.com', 'NovaSenha#1'); await tab('Clientes'); await btn('+ Novo').click();
  const f = field('Celular'); await f.pressSequentially('22'); if (await f.inputValue() !== '(22') throw new Error(await f.inputValue());
  await f.pressSequentially('998346850'); if (await f.inputValue() !== '(22) 99834-6850') throw new Error(await f.inputValue());
  for (let i = 0; i < 11; i++) await f.press('Backspace'); if (await f.inputValue() !== '') throw new Error('não apaga: ' + await f.inputValue()); await btn('Fechar').click();
});
await step('conta do cliente, sem preferência, cancelar libera o horário', async () => {
  await btn('Fechar').waitFor({ state: 'detached' }); await more('Barbeiros'); await btn('+ Novo').click(); await field('Nome').fill('Bruno'); await save();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const c = await ctx.newPage(); c.setDefaultTimeout(8000);
  c.on('pageerror', (e: Error) => errors.push(e.message)); c.on('dialog', (d: any) => d.accept());
  const b = (n: string) => c.getByRole('button', { name: n, exact: true }); const l = (n: string) => c.getByLabel(n, { exact: true });
  await c.goto('http://localhost:5600/#agendar'); await b('Criar conta').click(); await c.getByRole('dialog').waitFor();
  if (await l('Celular').getAttribute('placeholder') !== '(00) 00000-0000') throw new Error('exemplo errado');
  await c.screenshot({ path: '/tmp/janela.png' }); await l('Nome').fill('Lia'); await l('Celular').pressSequentially('22998346850');
  await l('E-mail').fill('lia@teste.com'); await l('Senha (4 ou mais)').fill('1234'); await b('Criar minha conta').click(); await c.getByText('Olá,').waitFor();
  await b('Sair').click(); await b('Já tenho conta').click(); await l('E-mail').fill('lia@teste.com'); await l('Senha (4 ou mais)').fill('9999'); await b('Entrar').click(); await c.getByText('E-mail ou senha incorretos').waitFor();
  await l('Senha (4 ou mais)').fill('1234'); await b('Entrar').click(); await c.getByText('Olá,').waitFor();
  await b('Sem preferência').click(); await c.getByRole('checkbox', { name: /Corte/ }).check();
  const day = await l('Dia').locator('option').nth(2).getAttribute('value'); await l('Dia').selectOption(day);
  await b('10:00').click(); await b('Confirmar agendamento').click(); await c.getByText('Horário marcado!').waitFor(); await c.getByText('Meus horários').waitFor();
  await c.screenshot({ path: '/tmp/conta.png', fullPage: true });
  await c.reload(); await c.getByText('Meus horários').waitFor(); await b('Cancelar').click(); await c.getByText('Meus horários').waitFor({ state: 'detached' });
  await b('Sem preferência').click(); await c.getByRole('checkbox', { name: /Corte/ }).check(); await l('Dia').selectOption(day); await b('10:00').waitFor();
  await ctx.close();
});
await step('sem internet: avisa e não confirma', async () => {
  await tab('Vendas'); await btn('Adicionar Pomada').click(); await page.context().setOffline(true); await btn('Finalizar venda').click(); await see(/NÃO foi confirmada/); await see(/Sem internet/); await page.context().setOffline(false);
});
if (errors.length) console.log('ERROS DE PÁGINA', errors);
await browser.close(); srv.close();
console.log('FIM');
