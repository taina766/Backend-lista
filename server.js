// Backend da lista de tarefas: Node.js + Express + Supabase
const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const COLUNAS_TAREFA = "id,title,description,completed,created_at";

function configuracaoSupabase() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const chave = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !chave) {
    const erro = new Error("Configure SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY no ambiente do backend.");
    erro.statusCode = 503;
    throw erro;
  }
  return { url, chave };
}

async function requisitarSupabase(caminho, { method = "GET", body, prefer } = {}) {
  const { url, chave } = configuracaoSupabase();
  const headers = {
    apikey: chave,
    "Content-Type": "application/json",
  };
  if (prefer) headers.Prefer = prefer;

  const resposta = await fetch(`${url}/rest/v1/${caminho}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const texto = await resposta.text();
  let dados = null;
  if (texto) {
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = { message: texto };
    }
  }
  if (!resposta.ok) {
    const erro = new Error(dados?.message || `Supabase retornou HTTP ${resposta.status}.`);
    erro.statusCode = resposta.status;
    throw erro;
  }
  return dados;
}

function converterTarefa(linha) {
  return {
    id: linha.id,
    title: linha.title,
    description: linha.description,
    completed: linha.completed,
    createdAt: Number(linha.created_at),
  };
}

async function responderErroSupabase(res, operacao) {
  try {
    await operacao();
  } catch (erro) {
    console.error("Erro ao acessar o Supabase:", erro);
    res.status(erro.statusCode === 503 ? 503 : 502).json({
      error: erro.statusCode === 503
        ? erro.message
        : "Não foi possível acessar o banco de dados. Tente novamente.",
    });
  }
}

// Valida o título e devolve mensagem de erro clara (ou null se estiver ok)
function validarTitulo(title) {
  if (typeof title !== "string" || !title.trim()) return "Digite um título para a tarefa.";
  if (title.trim().length > 120) return "O título pode ter no máximo 120 caracteres.";
  return null;
}

// Descrição é opcional, com limite de 300 caracteres
function validarDescricao(description) {
  if (description === undefined || description === null) return null;
  if (typeof description !== "string") return "A descrição precisa ser um texto.";
  if (description.trim().length > 300) return "A descrição pode ter no máximo 300 caracteres.";
  return null;
}

// Rota de saúde
app.get("/", (req, res) => res.json({ status: "ok", message: "API de tarefas funcionando" }));

// READ: listar todas
app.get("/api/tasks", (req, res) => responderErroSupabase(res, async () => {
  const tarefas = await requisitarSupabase(
    `tasks?select=${COLUNAS_TAREFA}&order=created_at.desc`,
  );
  res.json(tarefas.map(converterTarefa));
}));

// CREATE: criar (aceita completed/createdAt para permitir "Desfazer" uma exclusão)
app.post("/api/tasks", (req, res) => responderErroSupabase(res, async () => {
  const { title, description, completed, createdAt } = req.body || {};
  const erro = validarTitulo(title) || validarDescricao(description);
  if (erro) return res.status(400).json({ error: erro });

  const novaTarefa = {
    title: title.trim(),
    description: (description || "").trim(),
    completed: Boolean(completed),
    ...(Number.isFinite(createdAt) ? { created_at: Math.trunc(createdAt) } : {}),
  };
  const linhas = await requisitarSupabase(
    `tasks?select=${COLUNAS_TAREFA}`,
    { method: "POST", body: novaTarefa, prefer: "return=representation" },
  );
  if (!linhas?.[0]) throw new Error("Supabase não retornou a tarefa criada.");
  res.status(201).json(converterTarefa(linhas[0]));
}));

// UPDATE: editar título e/ou status
app.put("/api/tasks/:id", (req, res) => responderErroSupabase(res, async () => {
  const { title, description, completed } = req.body || {};
  const atualizacao = {};

  if (description !== undefined) {
    const erroDesc = validarDescricao(description);
    if (erroDesc) return res.status(400).json({ error: erroDesc });
    atualizacao.description = (description || "").trim();
  }
  if (title !== undefined) {
    const erro = validarTitulo(title);
    if (erro) return res.status(400).json({ error: erro });
    atualizacao.title = title.trim();
  }
  if (completed !== undefined) atualizacao.completed = Boolean(completed);

  const filtroId = `id=eq.${encodeURIComponent(req.params.id)}`;
  const linhas = Object.keys(atualizacao).length
    ? await requisitarSupabase(
      `tasks?${filtroId}&select=${COLUNAS_TAREFA}`,
      { method: "PATCH", body: atualizacao, prefer: "return=representation" },
    )
    : await requisitarSupabase(`tasks?${filtroId}&select=${COLUNAS_TAREFA}`);

  if (!linhas?.[0]) {
    return res.status(404).json({ error: "Tarefa não encontrada. Ela pode já ter sido removida." });
  }
  res.json(converterTarefa(linhas[0]));
}));

// DELETE: remover todas as concluídas (?completed=true)
app.delete("/api/tasks", (req, res) => responderErroSupabase(res, async () => {
  if (req.query.completed !== "true") {
    return res.status(400).json({ error: "Use ?completed=true para limpar as tarefas concluídas." });
  }
  await requisitarSupabase("tasks?completed=eq.true", { method: "DELETE" });
  res.status(204).end();
}));

// DELETE: remover uma tarefa
app.delete("/api/tasks/:id", (req, res) => responderErroSupabase(res, async () => {
  const linhas = await requisitarSupabase(
    `tasks?id=eq.${encodeURIComponent(req.params.id)}&select=id`,
    { method: "DELETE", prefer: "return=representation" },
  );
  if (!linhas?.length) {
    return res.status(404).json({ error: "Tarefa não encontrada. Ela pode já ter sido removida." });
  }
  res.status(204).end();
}));

// Rota inexistente
app.use((req, res) => res.status(404).json({ error: "Rota não encontrada." }));

// Local: node server.js  |  Vercel: usa o app exportado
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`API rodando em http://localhost:${PORT}`));
}

module.exports = app;
