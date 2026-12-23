# Integração ORBI, ANIBI, TORVEN e APOLVEN → CIFREN (conexão com 1 código)

## Como conectar
1. CIFREN › Configurações › Integrações › **Conectar** no sistema (com mais de uma empresa, escolha qual).
2. **Abrir o <sistema> e conectar** (o código vai no `#` do link, não chega ao servidor nem ao log) ou copiar e colar em Configurações › Integrações do sistema (APOLVEN: Seguradoras e Integrações › CIFREN).
3. Conferir o nome da empresa e tocar em **Conectar**. A data "a partir de" começa no dia 1º do mês; contas em aberto vão todas.

## O que vai
- Um lançamento do financeiro = uma conta no CIFREN (`external_id` = `r:<id>` a receber, `p:<id>` a pagar). Pago lá → baixado aqui; em aberto lá → conta a pagar/receber aqui.
- **Não vai:** transferência entre contas, sangria, suprimento, venda paga com crédito/vale-presente/permuta (o dinheiro já entrou quando o crédito foi vendido) e prêmio de seguro (APOLVEN).
- O nome do cliente/fornecedor só vai em conta em aberto.

## Regras
- O sistema compara e manda só o que mudou, a cada 3 minutos. Apagou ou desfez lá → vai como `cancelado` e o CIFREN estorna.
- Baixa feita por uma pessoa no CIFREN, ou conciliada com o extrato, nunca é desfeita pela integração (`conflict`).
- Conta cancelada por uma pessoa no CIFREN continua cancelada.
- Despesa que passa da alçada entra pendente (`pending: true`) e só é baixada depois de aprovada.
- O dinheiro entra na conta "<SISTEMA> (movimento)", criada sozinha, ou na escolhida em Opções.
- Categorias conhecidas caem nas do CIFREN; as outras são criadas com o próprio nome. Devolução = "Devoluções e estornos" (dedução no DRE).

## Segurança
- Chave cifrada no sistema de origem, só em hash no CIFREN; nunca aparece na tela depois de conectar; some ao desconectar.
- O sistema só fala com `https://cifren.lorler.com.br` (ou `CIFREN_URL`, para teste): código com outro endereço é recusado.
- Suporte e usuário master não conectam nem desconectam.

## API (`/api/integrations/lorler/v1`, Bearer)
- `GET /hello` → `{ ok, system, org, company, choose_company, account, features }`.
- `POST /movements` → `{ items: [{ external_id, kind, status, description, amount, due_date, competence_date, document_number, category_name, counterparty, paid }] }`. `paid: null` = desfazer a baixa da integração; sem `paid` = não mexer.
  Resposta por item: `created | updated | unchanged | cancelled | skipped | conflict | error`.

## Código nos sistemas
`backend/src/cifren/core.js` (igual nos quatro), `port.js` (o que é próprio), `routes/cifren.js`, tabelas `cifren_links` e `cifren_sent`; tela `CifrenCard.jsx`. Teste: `npm run test:cifren`.
