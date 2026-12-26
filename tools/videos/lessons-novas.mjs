// Aulas do Contador, das várias empresas, das finanças pessoais e da integração LORLER (dezembro/2026). Dados 100% fictícios.
import fs from 'node:fs';
import path from 'node:path';
const LOGO = '<span class="l"><img src="/favicon.svg" alt="" /></span>';
const slide = (tag, title, body) => `<div class="k">${LOGO}CIFREN · TREINAMENTO</div><div class="n">${tag}</div><h1 style="font-size:50px">${title}</h1>${body}<div class="m">Dados fictícios de exemplo</div>`;
const slist = (items) => `<ul class="b ${items.length <= 3 ? 'lg' : items.length >= 5 ? 'sm' : 'md'}">${items.map((t, i) => `<li data-i="${i + 1}">${t}</li>`).join('')}</ul>`;
const flowc = (items) => `<div class="flow w">${items.map((t, i) => `${i ? '<span class="ar">→</span>' : ''}<div>${t}</div>`).join('')}</div>`;
const para = (t) => `<p class="s">${t}</p>`;
const btn = (h, name) => h.page.getByRole('button', { name }).or(h.page.getByRole('link', { name })).locator('visible=true').first();
const panel = (h, title) => h.page.locator('main .card, main section').filter({ has: h.page.getByText(title, { exact: true }) }).locator('visible=true').last();
const num = (h, label) => h.page.locator('main').getByText(label, { exact: true }).locator('visible=true').first().locator('xpath=..');
const show = async (h, l) => { await h.unspot(); await h.center(l); await h.spot(l); };
const listOf = (x) => (Array.isArray(x) ? x : x?.items || []);
const pick = async (sel, re) => { const t = (await sel.locator('option').allTextContents()).find((o) => re.test(o)); if (t) await sel.selectOption({ label: t.trim() }); };
const ymd = (n = 0) => new Date(Date.now() - 3 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const month = (n) => { const d = new Date(Date.now() - 3 * 3600000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
/** Empresa do Simples com 12 meses de receita, sócia e funcionário: o contador já tem o que calcular. */
async function tax(api, h, { profile = true } = {}) {
  const base = [31200, 29800, 33500, 34100, 30900, 35200, 36800, 34700, 37400, 38900, 36200, 41500];
  if (!profile) return {};
  await api('PUT', '/contador/profile', { regime: 'simples', annex: 'III', cnae: '9602-5/01', cnae_desc: 'Cabeleireiros, manicure e pedicure', city: 'Campinas', uf: 'SP', iss_pct: 5, opened_on: '2020-03-02',
    people: [{ name: 'Marina Souza', kind: 'socio', gross: 5000 }, { name: 'Bruno Lima', kind: 'clt', gross: 2400 }], accountant: { name: 'Contabilidade Exemplo', crc: 'SP-000000/O', email: 'contato@exemplo.com' } });
  for (let i = 0; i < 12; i += 1) await api('PUT', `/contador/months/${month(i - 12)}`, { revenue: base[i], payroll: null });
  return {};
}
const org2 = async (api) => { await api('POST', '/companies', { name: 'Oficina Exemplo Ltda', trade_name: 'Oficina Exemplo' }); await api('POST', '/companies', { name: 'Salão Exemplo Ltda', trade_name: 'Salão Exemplo' }); return {}; };

export const NEW_LESSONS = [
  {
    n: 15, file: '15-contador-perfil-da-empresa', mod: 'contador', title: 'Contador: conte como é a sua empresa', routes: ['/contador/perfil'], start: '/contador',
    desc: 'O primeiro passo do contador: informar o regime, a atividade e quem recebe todo mês.',
    learn: ['Abrir o perfil da empresa', 'Escolher o regime e a atividade', 'Informar sócios e funcionários'],
    steps: [
      { tag: 'Para que serve', act: (h) => h.card(slide('Meu contador', 'Um escritório de contabilidade seu', slist(['Calcula os impostos do mês', 'Avisa antes de cada prazo', 'Mostra se a empresa paga imposto demais']))), say: ['O contador do CIFREN calcula os impostos, avisa os prazos e compara os regimes. Para isso, ele precisa conhecer a sua empresa.'] },
      { tag: 'Abrir', act: async (h) => { await h.card(null); await h.go('/contador'); await h.spot(btn(h, /Preencher|perfil/i)); }, say: ['No menu, em Contador, clique em Meu contador. Na primeira vez, ele pede o perfil da empresa.'] },
      { tag: 'CNPJ', act: async (h) => { await h.unspot(); await h.go('/contador/perfil'); await show(h, panel(h, '1. A empresa')); }, say: ['Com o CNPJ cadastrado, o botão Buscar traz a atividade e a cidade da base pública. Confira tudo.'] },
      { tag: 'Regime', act: async (h) => { await h.unspot(); const r = h.page.getByRole('radio', { name: /Simples Nacional/ }).first(); await h.center(r); await r.check({ force: true }); await h.sleep(500); await h.spot(h.page.getByRole('radiogroup', { name: 'Regime' })); }, say: ['Escolha o regime de hoje. Na dúvida, veja a última guia que você pagou, ou pergunte ao seu contador.'] },
      { tag: 'Atividade', act: async (h) => { await h.unspot(); const r = h.page.getByText('Salão, oficina, manutenção, escola').first(); await h.click(r, { wait: 600 }); await h.spot(h.page.getByRole('radiogroup', { name: 'Atividade' })); }, say: ['No Simples, escolha o que a empresa vende. Cada opção traz exemplos. Isso define a tabela do imposto.'] },
      { tag: 'Pessoas', act: async (h) => { await h.unspot(); const p = panel(h, '4. Quem recebe todo mês'); await h.center(p); await h.click(p.getByRole('button').first(), { wait: 600 }); await h.type(p.getByLabel('Nome').first(), 'Marina Souza', { delay: 45 }); await h.type(p.getByLabel('Valor bruto').first(), '500000', { delay: 45 }); await h.spot(p); }, say: ['Agora, informe quem recebe todo mês: os sócios, com o pró-labore, e os funcionários registrados.'] },
      { tag: 'Salvar', act: async (h) => { await h.unspot(); await h.click(btn(h, 'Salvar o perfil'), { wait: 2500 }); }, say: ['Clique em Salvar o perfil. Pronto: o contador já começa a calcular. Mudou alguma coisa na empresa? Volte aqui e atualize.'] },
      { tag: 'Importante', act: async (h) => { await h.card(slide('Importante', 'O CIFREN calcula e avisa', para('Balanço oficial, escrituração e troca de regime precisam de um contador com registro no CRC. Ele não transmite declarações nem paga guias sem você.'))); }, say: ['O CIFREN calcula, confere e avisa. Ele não envia declarações nem paga nada sozinho. O balanço oficial continua com um contador registrado.'] },
    ],
  },
  {
    n: 16, file: '16-contador-o-que-fazer-hoje', mod: 'contador', title: 'Contador: o que fazer hoje, painel e equipe', routes: ['/contador', '/contador/painel', '/contador/equipe'], start: '/contador',
    desc: 'Em uma tela, os prazos, quanto separar para impostos e como a empresa está indo.',
    learn: ['Ler a tela Meu contador', 'Acompanhar o painel da empresa', 'Conhecer a equipe'], setup: tax,
    steps: [
      { tag: 'Hoje', act: async (h) => { await show(h, h.page.locator('main h1').first()); }, say: ['Meu contador abre com um resumo: se há algo atrasado e quantos prazos estão chegando.'] },
      { act: async (h) => { await show(h, num(h, 'Separe para impostos (30 dias)')); }, say: ['Este é o número mais útil: quanto separar para os impostos dos próximos trinta dias.'] },
      { tag: 'Prazos', act: async (h) => { await show(h, panel(h, 'Próximos prazos')); }, say: ['Em Próximos prazos, cada guia aparece com o dia e o valor. Clique em uma para ver a conta e o que fazer.'] },
      { tag: 'Receita', act: async (h) => { await show(h, panel(h, 'De onde veio a receita')); }, say: ['Aqui você vê de onde veio a receita: o que foi lançado no CIFREN e o que veio de cada sistema LORLER ligado.'] },
      { tag: 'Painel', act: async (h) => { await h.unspot(); await h.go('/contador/painel'); await h.sleep(900); await show(h, panel(h, 'Receita e gastos por mês')); }, say: ['Em Painel, o gráfico compara a receita e os gastos de cada mês.', 'Embaixo, ele diz em palavras o que precisa da sua atenção.'] },
      { tag: 'Equipe', act: async (h) => { await h.unspot(); await h.go('/contador/equipe'); await h.spot(h.page.locator('main ul').first()); }, say: ['Em Equipe de contadores, cada especialista cuida de uma parte: impostos, folha, balanço, regime, cadastro e leis.', 'A etiqueta mostra se está em dia ou se você precisa resolver algo.'] },
    ],
  },
  {
    n: 17, file: '17-contador-guias-e-obrigacoes', mod: 'contador', title: 'Contador: guias, do cálculo ao pagamento', routes: ['/contador/guias'], start: '/contador/guias',
    desc: 'Ver como o imposto foi calculado, conferir com a guia oficial, aprovar e pagar pelo contas a pagar.',
    learn: ['Encontrar o que está em aberto', 'Entender a conta do imposto', 'Aprovar e mandar para o contas a pagar'], setup: tax,
    steps: [
      { tag: 'A lista', act: async (h) => { await h.spot(h.page.locator('main table').first()); }, say: ['Em Guias e obrigações fica tudo o que a empresa precisa pagar ou declarar, com o dia e o que acontece se atrasar.'] },
      { tag: 'Resumo', act: async (h) => { await show(h, num(h, 'Atrasadas').locator('xpath=..')); }, say: ['No alto, quanto pagar em trinta dias, o que está atrasado e a multa estimada até hoje.'] },
      { tag: 'A conta', act: async (h) => { await h.unspot(); const r = h.page.locator('main table tbody tr').filter({ hasText: /DAS|Simples/ }).filter({ hasNotText: /Declara|PGDAS|DEFIS/ }).first(); await h.center(r); await h.click(r.getByRole('button').last(), { wait: 1100 }); await h.spot(h.dlg()); }, say: ['Abra a guia do Simples. O CIFREN mostra a conta passo a passo: a receita, a faixa e a alíquota que vale para você.'] },
      { tag: 'Guia oficial', act: async (h) => { await h.unspot(); const t = h.dlg().getByText('O que fazer agora').first(); await h.center(t); await h.spot(t.locator('xpath=..')); }, say: ['Em O que fazer agora, o link abre o site oficial, onde você gera a guia de verdade. A senha do governo é sua: o CIFREN nunca pede.'] },
      { tag: 'Aprovar', act: async (h) => { await h.unspot(); const c = h.dlg().getByText(/Conferi o valor/).first(); await h.center(c); await h.click(c, { wait: 500 }); await h.spot(h.dlg().getByRole('button', { name: /^Aprovar/ })); }, say: ['Confira se o valor é igual ao da guia oficial, marque Conferi e clique em Aprovar.'] },
      { act: async (h) => { await h.unspot(); await h.click(h.dlg().getByRole('button', { name: /^Aprovar/ }), { wait: 2200 }); await h.go('/pagar'); await h.spot(h.page.locator('main table').first()); }, say: ['A guia vai para Contas a pagar, com o vencimento certo. Pagou e deu baixa lá? O contador já sabe.'] },
      { tag: 'Avulsa', act: async (h) => { await h.unspot(); await h.go('/contador/guias'); await h.spot(btn(h, 'Guia avulsa')); }, say: ['Tem outra conta com prazo, como o IPTU ou a taxa do alvará? Use Guia avulsa, e o aviso chega igual.'] },
    ],
  },
  {
    n: 18, file: '18-contador-regime-folha-e-cnae', mod: 'contador', title: 'Contador: regime, folha e CNAE', routes: ['/contador/regime', '/contador/folha', '/contador/cnae'], start: '/contador/regime',
    desc: 'Descobrir se a empresa paga imposto demais, ver a folha de cada pessoa e achar o CNAE certo.',
    learn: ['Comparar os regimes', 'Ver a folha e o pró-labore', 'Procurar um CNAE'], setup: tax,
    steps: [
      { tag: 'Comparar', act: async (h) => { await show(h, panel(h, 'Impostos da empresa por ano')); }, say: ['Em Regime tributário, o CIFREN calcula quanto a empresa pagaria em cada regime, com os seus números de doze meses.'] },
      { tag: 'E se', act: async (h) => { await h.unspot(); const p = panel(h, 'Mude os números e veja na hora'); await h.center(p); await h.type(p.getByLabel('Receita em 12 meses'), '90000000', { delay: 60 }); await h.sleep(1300); await h.spot(p); }, say: ['Quer saber o que acontece se vender mais? Mude os números, e a comparação refaz na hora. Nada é gravado.'] },
      { tag: 'Meses', act: async (h) => { await show(h, panel(h, 'Receita e folha de cada mês')); }, say: ['Usava outro sistema antes? Informe aqui a receita dos meses antigos. Ela entra na conta do imposto.'] },
      { tag: 'Folha', act: async (h) => { await h.unspot(); await h.go('/contador/folha'); await h.spot(h.page.locator('main table').first()); }, say: ['Em Folha e pró-labore, veja o bruto, os descontos e o líquido de cada pessoa, com a tabela do ano.'] },
      { tag: 'CNAE', act: async (h) => { await h.unspot(); await h.page.route('**/api/contador/cnae*', (r) => r.fulfill({ json: { items: [{ code: '9602-5/01', desc: 'Cabeleireiros, manicure e pedicure', section: 'S: Outras atividades de serviços', match: 'Manicure; serviços de', annex: 'III' }], annexes: {}, source: 'IBGE, CNAE Subclasses' } })); await h.go('/contador/cnae'); await h.type(h.page.getByLabel('O que a empresa faz?'), 'manicure', { delay: 80 }); await h.sleep(2200); await h.spot(h.page.locator('main ul.card, main ul').first()); }, say: ['Em CNAE e atividades, escreva o que a empresa faz com as suas palavras. A lista é a oficial do IBGE, com o anexo do Simples sugerido.'] },
      { tag: 'Cuidado', act: async (h) => { await h.unspot(); await h.card(slide('Antes de mudar', 'Confirme com o contador', para('Trocar o regime ou o CNAE tem prazo e efeito no ano todo. O CIFREN mostra os números. A decisão é sua, com o seu contador.'))); }, say: ['Trocar de regime ou de CNAE tem prazo e vale para o ano todo. Use os números para conversar com o seu contador antes de decidir.'] },
    ],
  },
  {
    n: 19, file: '19-contador-certidoes-radar-e-demonstrativos', mod: 'contador', title: 'Contador: certidões, radar da lei e demonstrativos', routes: ['/contador/documentos', '/contador/radar', '/contador/demonstrativos', '/contador/fontes'], start: '/contador/documentos',
    desc: 'Não deixar um documento vencer, acompanhar o que mudou na lei e imprimir o balanço gerencial.',
    learn: ['Guardar a validade das certidões', 'Usar o radar da lei', 'Imprimir os demonstrativos'], setup: async (api, h) => { await tax(api, h); await api('POST', '/contador/papers', { kind: 'alvara', name: 'Alvará de funcionamento', number: '2026/0145', expires_on: ymd(22) }); return {}; },
    steps: [
      { tag: 'Certidões', act: async (h) => { await h.spot(h.page.locator('main ul').first()); }, say: ['Em Certidões e licenças, guarde a validade de cada documento. O aviso chega trinta dias antes de vencer.'] },
      { act: async (h) => { await show(h, panel(h, 'Ainda não cadastrados')); }, say: ['A lista mostra os mais pedidos por bancos e licitações. Onde existe, o link Renovar abre o site oficial.'] },
      { tag: 'Radar', act: async (h) => { await h.unspot(); await h.go('/contador/radar'); await h.sleep(600); await h.spot(h.page.getByText('calendário do Simples Nacional').first().locator('xpath=ancestor::*[self::li or contains(@class,"card")][1]')); }, say: ['O Radar da lei consulta o Diário Oficial da União duas vezes por dia e separa o que fala de imposto e de folha.', 'Marque cada publicação como lida, não me afeta, ou para ver com o contador.'] },
      { tag: 'Demonstrativos', act: async (h) => { await h.unspot(); await h.go('/contador/demonstrativos'); await h.sleep(900); await h.spot(h.page.locator('main .card').first()); }, say: ['Em Demonstrativos estão a DRE, o balanço gerencial e o faturamento mês a mês, que o banco costuma pedir. Dá para imprimir.'] },
      { tag: 'Fontes', act: async (h) => { await h.unspot(); await h.go('/contador/fontes'); await h.spot(h.page.locator('main .card').first()); }, say: ['Em Fontes e autorizações, veja de onde vem cada informação, o que já está ligado e o que depende de você.'] },
    ],
  },
  {
    n: 20, file: '20-varias-empresas', mod: 'config', title: 'Várias empresas: cada um só vê a sua', routes: ['/empresas'], start: '/empresas',
    desc: 'Cuidar de vários CNPJs em um só CIFREN, sem que o usuário de uma empresa veja a outra.',
    learn: ['Cadastrar outra empresa', 'Trocar de empresa na tela', 'Dar acesso só à empresa certa'], setup: org2,
    steps: [
      { tag: 'Empresas', act: async (h) => { await h.spot(h.page.locator('main .card').first()); }, say: ['Em Configurações, Empresas, fica cada CNPJ que você cuida.'] },
      { tag: 'Nova', act: async (h) => { await h.unspot(); await h.click(btn(h, 'Nova empresa'), { wait: 900 }); await h.type(h.dlg().getByLabel('Razão social ou nome'), 'Bar Exemplo Ltda', { delay: 45 }); await h.spot(h.dlg()); }, say: ['Para incluir outra, clique em Nova empresa e informe o nome e o CNPJ.'] },
      { act: async (h) => { await h.unspot(); await h.click(h.dlg().getByRole('button', { name: /Salvar|Criar|Cadastrar/ }).last(), { wait: 1500 }); await h.spot(h.page.locator('main .card').first()); }, say: ['Cada empresa tem as suas contas, os seus clientes e o seu perfil no contador.'] },
      { tag: 'Trocar', act: async (h) => { await h.unspot(); await h.spot(h.page.locator('header select').first()); }, say: ['No alto da tela, escolha a empresa que quer ver. Ou deixe em Todas as empresas, para olhar o conjunto.'] },
      { tag: 'Acesso', act: async (h) => { await h.unspot(); await h.go('/usuarios'); await h.click(btn(h, 'Convidar usuário'), { wait: 1000 }); await h.type(h.dlg().getByLabel('Nome').first(), 'Bruno Lima', { delay: 40 }); await h.type(h.dlg().getByLabel('E-mail').first(), 'bruno@oficina-exemplo.com', { delay: 25 }); const c = h.dlg().getByText('Oficina Exemplo').first(); await h.center(c); await h.click(c, { wait: 500 }); await h.spot(c.locator('xpath=ancestor::fieldset[1] | ancestor::div[2]').last()); }, say: ['Ao convidar alguém, em Usuários e perfis, marque só a empresa dessa pessoa.'] },
      { tag: 'O que ela vê', act: async (h) => { await h.unspot(); await h.esc(); await h.card(slide('Separação', 'Uma empresa não vê a outra', slist(['Contas, clientes e documentos das outras somem', 'Relatórios e buscas também', 'O dono e o administrador do grupo veem tudo']))); }, say: ['Para o Bruno, as outras empresas não existem: contas, clientes, documentos e relatórios somem. Só quem administra o grupo vê tudo.'] },
    ],
  },
  {
    n: 21, file: '21-financas-pessoais', mod: 'pessoal', title: 'Finanças pessoais: o seu dinheiro, separado da empresa', routes: ['/pessoal'], start: '/',
    desc: 'Criar um espaço só seu, importar o extrato do banco com categorias, ter orçamentos e simular o imposto de renda.',
    learn: ['Criar um espaço pessoal', 'Importar o extrato com categorias', 'Usar orçamentos, metas e o imposto de renda'],
    setup: async () => { const f = path.resolve('out', 'extrato-exemplo.csv'); const d = (n) => ymd(n).split('-').reverse().join('/'); fs.writeFileSync(f, `Data;Descrição;Valor\n${d(-9)};Pró-labore;5000,00\n${d(-8)};Supermercado Exemplo;-412,35\n${d(-6)};Conta de luz;-186,20\n${d(-4)};Farmácia Exemplo;-74,90\n${d(-2)};Posto Exemplo;-220,00\n`); return { csv: f }; },
    steps: [
      { tag: 'O lado pessoal', act: async (h) => { await h.spot(h.page.getByRole('button', { name: 'Pessoal' }).or(h.page.getByRole('tab', { name: 'Pessoal' })).or(h.page.getByRole('link', { name: 'Pessoal' })).first()); }, say: ['No alto do menu, troque de Empresa para Pessoal. É o seu dinheiro, separado do dinheiro da empresa.'] },
      { tag: 'Espaço', act: async (h) => { await h.unspot(); await h.go('/pessoal'); await h.click(btn(h, 'Novo espaço'), { wait: 900 }); await h.type(h.dlg().getByLabel('Nome do espaço'), 'Casa', { delay: 80 }); await h.spot(h.dlg()); }, say: ['Crie um espaço, como Casa. Você pode ter vários, e só entra quem você convidar.'] },
      { tag: 'Extrato', act: async (h) => { await h.unspot(); await h.click(h.dlg().getByRole('button', { name: 'Criar' }), { wait: 1800 }); await h.click(h.page.getByRole('tab', { name: 'Lançamentos' }), { wait: 900 }); await h.click(btn(h, /Importar extrato/), { wait: 900 }); await h.spot(h.dlg()); }, say: ['Em Lançamentos, use Importar extrato. Baixe o arquivo no aplicativo do banco e escolha aqui: O F X, C S V ou P D F.'] },
      { act: async (h, st) => { await h.unspot(); await h.dlg().locator('input[type=file]').setInputFiles(st.csv); await h.sleep(2200); await pick(h.dlg().getByLabel('Categoria do gasto').first(), /Aliment|Mercado/); await h.sleep(500); await h.spot(h.dlg().locator('table')); }, say: ['Confira os lançamentos e escolha a categoria de cada gasto. O que já foi importado antes não entra de novo.'] },
      { act: async (h) => { await h.unspot(); await h.click(h.dlg().getByRole('button', { name: 'Importar selecionados' }), { wait: 1800 }); await h.spot(h.page.locator('main table, main ul').last()); }, say: ['Clique em Importar selecionados. Em segundos, o mês está lançado.'] },
      { tag: 'Orçamentos', act: async (h) => { await h.unspot(); await h.click(h.page.getByRole('tab', { name: 'Orçamentos' }), { wait: 1000 }); }, say: ['Em Orçamentos, diga quanto quer gastar por mês em cada categoria. Em Metas, junte para um objetivo.'] },
      { tag: 'Imposto de renda', act: async (h) => { await h.click(h.page.getByRole('tab', { name: 'Imposto de renda' }), { wait: 1500 }); }, say: ['Em Imposto de renda, o CIFREN simula a declaração completa e a simplificada, e mostra qual sai mais barata.'] },
      { tag: 'Compartilhar', act: async (h) => { await h.click(h.page.getByRole('tab', { name: 'Compartilhar' }), { wait: 1200 }); }, say: ['Quer dividir com alguém da família? Em Compartilhar, convide a pessoa e escolha se ela pode mudar ou só olhar.'] },
    ],
  },
  {
    n: 22, file: '22-conectar-os-sistemas-lorler', mod: 'config', title: 'Conectar os sistemas LORLER com um código', routes: ['/configuracoes/integracoes'], start: '/configuracoes/integracoes',
    desc: 'ORBI, ANIBI, TORVEN, APOLVEN e RUSTEN enviam o movimento para o CIFREN sozinhos.',
    learn: ['Gerar o código de cada sistema', 'Conectar no sistema', 'Conferir e desconectar'],
    steps: [
      { tag: 'A ideia', act: (h) => h.card(slide('Integrações LORLER', 'Você lança uma vez só', flowc(['<b>ORBI, ANIBI, TORVEN, APOLVEN, RUSTEN</b>o dia a dia', '<b>Um código</b>para cada um', '<b>CIFREN</b>financeiro e impostos']))), say: ['Quem usa outro sistema LORLER não precisa digitar nada duas vezes. Com um código, as vendas e as despesas vêm sozinhas para o CIFREN.'] },
      { tag: 'Os cartões', act: async (h) => { await h.card(null); await h.spot(h.page.locator('main ul').first()); }, say: ['Em Configurações, Integrações, há um cartão para cada sistema, com o que cada um envia.'] },
      { tag: 'O código', act: async (h) => { await h.unspot(); const c = h.page.locator('li.card').filter({ has: h.page.getByText('ORBI', { exact: true }) }).first(); await h.click(c.getByRole('button', { name: /^Conectar/ }), { wait: 1300 }); await h.spot(h.dlg().getByRole('link', { name: /Abrir o ORBI/ })); }, say: ['No cartão do seu sistema, clique em Conectar. O jeito mais fácil é o botão que abre o sistema já com o código: lá, é só confirmar.'] },
      { act: async (h) => { await h.unspot(); await h.spot(h.dlg().getByLabel('Código de conexão')); }, say: ['Se preferir, copie o código e cole na tela de Integrações do outro sistema. Ele aparece só uma vez, porque funciona como uma chave.'] },
      { tag: 'O que vem', act: async (h) => { await h.unspot(); await h.esc(); await h.card(slide('O que chega de cada um', 'Cada sistema com o seu', slist(['<b>ORBI e ANIBI:</b> vendas, despesas e o que os clientes devem', '<b>TORVEN:</b> pagamentos das OS e do balcão, e despesas', '<b>APOLVEN:</b> comissões, repasses e despesas', '<b>RUSTEN:</b> fiado e crédito dos associados']))); }, say: ['Do ORBI e do ANIBI chegam as vendas e as despesas. Do TORVEN, os pagamentos das ordens de serviço e do balcão.', 'Do APOLVEN, as comissões e os repasses. E do RUSTEN, a conta dos associados.'] },
      { tag: 'Mais empresas', act: (h) => h.card(slide('Tem mais de uma empresa?', 'Um código para cada', para('Na visão de todas as empresas, o CIFREN pergunta: <b>De qual empresa é este sistema?</b> O movimento entra na empresa que você marcar.'))), say: ['Tem mais de uma empresa? Ao conectar, o CIFREN pergunta de qual empresa é aquele sistema. Marque a certa, e o movimento entra no lugar certo. É um código para cada empresa.'] },
      { tag: 'Parar', act: async (h) => { await h.card(null); await h.top(); }, say: ['Para parar, use Desconectar, aqui ou no outro sistema. O que já chegou continua no CIFREN.'] },
    ],
  },
];
