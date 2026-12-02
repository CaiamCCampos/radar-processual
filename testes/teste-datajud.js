// Teste da API Pública do DataJud (CNJ)
// Objetivo: buscar processos com trânsito em julgado e classificar a fase
// (valor a receber, arquivado etc.), e verificar se o valor da causa vem na API.
//
// Requisitos: Node.js 18 ou mais novo (https://nodejs.org, versão LTS).
//
// Como usar (no terminal, na pasta deste arquivo):
//   node teste-datajud.js                      -> busca 100 processos no TRT-2
//   node teste-datajud.js tjsp 200             -> busca 200 processos no TJSP
//   node teste-datajud.js processo 00012345620205020001 trt2
//                                              -> mostra um processo específico
//
// Saída: resumo no terminal + arquivos resultado.csv (abre no Excel)
// e resultado.json (dados completos).

const fs = require("fs");

// Chave pública do CNJ. Se parar de funcionar, pegue a atual em:
// https://datajud-wiki.cnj.jus.br/api-publica/acesso
const API_KEY =
  process.env.DATAJUD_KEY ||
  "cDZHYzlZa0JadVREZDJCendQbXY6SkJlTzNjLV9TRENyQk1RdnFKZGRQdw==";

const BASE = "https://api-publica.datajud.cnj.jus.br";
const COD_TRANSITO_JULGADO = 848; // código CNJ (TPU) do movimento "Trânsito em julgado"

async function consultar(tribunal, corpo) {
  // Tenta de novo quando o CNJ responde "fila cheia" (429) ou erro de servidor (5xx)
  for (let tentativa = 1; tentativa <= 6; tentativa++) {
    try {
      return await consultarUmaVez(tribunal, corpo);
    } catch (e) {
      const temporario = /Erro (429|5\d\d)/.test(e.message) || /fetch failed|aborted/i.test(e.message);
      if (!temporario || tentativa === 6) throw e;
      const espera = 5000 * tentativa;
      console.log(`  tentativa ${tentativa} falhou (${e.message.slice(0, 40)}...), nova tentativa em ${espera / 1000}s`);
      await new Promise((r) => setTimeout(r, espera));
    }
  }
}

async function consultarUmaVez(tribunal, corpo) {
  const url = `${BASE}/api_publica_${tribunal.toLowerCase()}/_search`;
  const resp = await fetch(url, {
    signal: AbortSignal.timeout(60000),
    method: "POST",
    headers: {
      Authorization: `APIKey ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(corpo),
  });
  if (!resp.ok) {
    const texto = await resp.text();
    throw new Error(`Erro ${resp.status} no ${tribunal}: ${texto.slice(0, 300)}`);
  }
  const dados = await resp.json();
  return dados.hits?.hits?.map((h) => h._source) ?? [];
}

// Classifica a fase do processo pelos nomes das movimentações
function classificar(p) {
  const nomes = (p.movimentos || [])
    .map((m) => `${m.nome || ""} ${(m.complementosTabelados || []).map((c) => c.nome || "").join(" ")}`)
    .join(" | ")
    .toLowerCase();

  const tem = (re) => re.test(nomes);
  const arquivado = tem(/arquivad[oa] definitivamente|baixa definitiva/);
  const transito = tem(/tr[aâ]nsito em julgado/);
  const pagamento = tem(/precat[oó]rio|requisi[cç][aã]o de pequeno valor|\brpv\b|alvar[aá]/);
  const cobranca = tem(/cumprimento de senten[cç]a|execu[cç][aã]o|homologa[cç][aã]o de c[aá]lculos|liquida[cç][aã]o/);
  const procedente = tem(/proced[eê]ncia|procedente/);

  let fase = "Outra";
  if (arquivado) fase = "Arquivado";
  else if (pagamento) fase = "Valor prestes a sair (RPV/precatório/alvará)";
  else if (cobranca) fase = "Em cobrança (cumprimento/execução)";
  else if (transito) fase = "Trânsito em julgado";

  return { fase, procedente, transito, arquivado };
}

function ultimaMov(p) {
  const movs = [...(p.movimentos || [])].sort((a, b) =>
    String(b.dataHora || "").localeCompare(String(a.dataHora || ""))
  );
  return movs[0] ? `${(movs[0].dataHora || "").slice(0, 10)} - ${movs[0].nome}` : "";
}

function paraCsv(linhas) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const cab = Object.keys(linhas[0] || {});
  return [cab.map(esc).join(";"), ...linhas.map((l) => cab.map((c) => esc(l[c])).join(";"))].join("\n");
}

async function buscarLista(tribunal, tamanho) {
  console.log(`\nBuscando ${tamanho} processos com trânsito em julgado no ${tribunal.toUpperCase()}...\n`);
  const processos = await consultar(tribunal, {
    size: tamanho,
    query: { bool: { must: [{ match: { "movimentos.codigo": COD_TRANSITO_JULGADO } }] } },
    sort: [{ "@timestamp": { order: "desc" } }],
  });

  if (!processos.length) {
    console.log("Nenhum processo retornado.");
    return;
  }

  // Descobre quais campos a API devolve (para ver se existe valor da causa)
  const campos = new Set();
  processos.forEach((p) => Object.keys(p).forEach((k) => campos.add(k)));
  const campoValor = [...campos].find((k) => /valor/i.test(k));

  const linhas = processos.map((p) => {
    const c = classificar(p);
    return {
      numero: p.numeroProcesso,
      tribunal: p.tribunal,
      grau: p.grau,
      classe: p.classe?.nome,
      assuntos: (p.assuntos || []).map((a) => a.nome).join(", "),
      vara: p.orgaoJulgador?.nome,
      ajuizamento: (p.dataAjuizamento || "").slice(0, 8),
      fase: c.fase,
      sentenca_procedente: c.procedente ? "sim" : "",
      ultima_movimentacao: ultimaMov(p),
      valor: campoValor ? p[campoValor] : "",
    };
  });

  // Resumo
  const contagem = {};
  linhas.forEach((l) => (contagem[l.fase] = (contagem[l.fase] || 0) + 1));
  console.log("Processos por fase:");
  Object.entries(contagem)
    .sort((a, b) => b[1] - a[1])
    .forEach(([f, n]) => console.log(`  ${String(n).padStart(4)}  ${f}`));

  console.log(`\nCampos que a API devolve: ${[...campos].join(", ")}`);
  console.log(
    campoValor
      ? `\n>> A API TRAZ um campo de valor: "${campoValor}"`
      : "\n>> A API NÃO traz valor da causa (confirma que o valor precisa vir da Judit)."
  );

  console.log("\nExemplos (fase de pagamento):");
  linhas
    .filter((l) => l.fase.startsWith("Valor prestes"))
    .slice(0, 5)
    .forEach((l) => console.log(`  ${l.numero} | ${l.classe} | ${l.ultima_movimentacao}`));

  fs.writeFileSync("resultado.csv", "﻿" + paraCsv(linhas), "utf8");
  fs.writeFileSync("resultado.json", JSON.stringify(processos, null, 2), "utf8");
  console.log("\nArquivos salvos: resultado.csv (Excel) e resultado.json\n");
}

async function buscarProcesso(numero, tribunal) {
  const limpo = numero.replace(/\D/g, "");
  console.log(`\nBuscando processo ${limpo} no ${tribunal.toUpperCase()}...\n`);
  const processos = await consultar(tribunal, {
    query: { match: { numeroProcesso: limpo } },
  });
  if (!processos.length) {
    console.log("Não encontrado (pode estar em segredo de justiça ou em outro tribunal).");
    return;
  }
  const p = processos[0];
  const c = classificar(p);
  console.log(`Classe: ${p.classe?.nome}`);
  console.log(`Vara: ${p.orgaoJulgador?.nome}`);
  console.log(`Assuntos: ${(p.assuntos || []).map((a) => a.nome).join(", ")}`);
  console.log(`Fase: ${c.fase}`);
  console.log(`Última movimentação: ${ultimaMov(p)}`);
  console.log(`Campos disponíveis: ${Object.keys(p).join(", ")}`);
  fs.writeFileSync(`processo-${limpo}.json`, JSON.stringify(p, null, 2), "utf8");
  console.log(`\nDados completos salvos em processo-${limpo}.json\n`);
}

(async () => {
  try {
    const [a, b, c] = process.argv.slice(2);
    if (a === "processo") {
      if (!b) throw new Error("Informe o número do processo.");
      await buscarProcesso(b, c || "trt2");
    } else {
      await buscarLista(a || "trt2", Math.min(Number(b) || 100, 1000));
    }
  } catch (e) {
    console.error("\nFalhou:", e.message, "\n");
    process.exit(1);
  }
})();
