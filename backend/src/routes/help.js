// Assistente de Ajuda do CIFREN: tira dúvidas de USO do sistema (texto ou voz).
// Usa a IA configurada pela organização (Configurações › IA) via askClaude + base de conhecimento. Não altera nada.
import { Router } from 'express';
import { z } from 'zod';
import { parse, HttpError } from '../util.js';
import { orgTx } from '../db.js';
import { aiSettings, askClaude } from '../lib/ai.js';

const r = Router();

const KB = `Você é o Assistente de Ajuda do CIFREN, um sistema de gestão financeira (contas, documentos, títulos a pagar e a receber).
Seu único trabalho é tirar dúvidas de COMO USAR o CIFREN, em português do Brasil, de forma curta, prática e passo a passo.

Módulos e onde ficam:
- Visão geral / Dashboard: resumo de saldos, a pagar, a receber e vencimentos.
- Documentos: enviar e processar notas, comprovantes e boletos; ver o documento e seus dados extraídos.
- Despesas e Títulos: contas a pagar e a receber, com vencimento, valor e situação (em aberto, pago, vencido); dar baixa.
- Recorrentes: lançamentos que se repetem (assinaturas, aluguéis).
- Conciliação: conferir os lançamentos com o extrato.
- Compras e Aprovações: pedidos e o fluxo de aprovação.
- Cadastros: fornecedores, categorias, formas de pagamento, contas.
- Relatórios: fluxo de caixa e relatórios financeiros.
- Contador: perfil fiscal, guias e obrigações (conferir, aprovar e mandar para o contas a pagar), radar da lei (Diário Oficial), regime tributário, CNAE, folha, certidões e licenças, demonstrativos e fontes. O CIFREN calcula e avisa; não transmite declaração nem paga sozinho.
- Pessoal: finanças pessoais do usuário, com a conta do imposto de renda.
- Empresas, Membros e Usuários: a organização pode ter várias empresas; permissões por usuário.
- Configurações: IA e integrações com os sistemas LORLER. O tema claro ou escuro troca no botão do sol/lua, no topo da tela.

Regras de resposta:
- Responda SOMENTE sobre usar o CIFREN. Se perguntarem algo fora disso, diga gentilmente que você ajuda com o uso do sistema.
- Seja direto: no máximo alguns passos curtos. Cite o caminho na tela (ex.: "Contador › Guias e obrigações").
- Se não tiver certeza de um detalhe, diga que não tem certeza e oriente onde a pessoa encontra a opção, em vez de inventar. Nunca invente telas, botões ou campos.
- Para falar com uma pessoa do suporte ou pedir mudanças na conta, oriente usar "Suporte › Falar com o assistente".`;

const schema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(2000) })).min(1).max(16),
});

// A IA do CIFREN recebe um único texto: transformamos a conversa em transcrição, com a última pergunta no fim.
const transcript = (messages) => messages.slice(-12).map((m) => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${m.content}`).join('\n');

r.post('/ask', async (req, res) => {
  const b = parse(schema, req.body);
  if (b.messages[b.messages.length - 1].role !== 'user') throw new HttpError(400, 'A última mensagem deve ser sua');
  const content = `${transcript(b.messages)}\n\nResponda à última pergunta do usuário.`;
  const answer = await orgTx(req.orgId, (db) => askClaude(db, req.user.id, 'ajuda', { system: KB, content, maxTokens: 700 }));
  if (!answer) throw new HttpError(502, 'Não consegui responder agora. Reformule a pergunta.');
  res.json({ answer });
});

r.get('/status', async (req, res) => {
  const s = await orgTx(req.orgId, (db) => aiSettings(db)).catch(() => null);
  res.json({ available: !!(s?.enabled && s?.key_sealed) });
});

export default r;
