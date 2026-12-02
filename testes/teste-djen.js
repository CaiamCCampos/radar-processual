// Teste da API do DJEN (Diário de Justiça Eletrônico Nacional) - comunica.pje.jus.br
// A API não tem documentação oficial publicada. Este teste tenta algumas
// buscas e mostra o que cada uma devolve (status, campos e exemplos).
//
// Uso: node teste-djen.js [siglaTribunal] [dias]
//   node teste-djen.js TRT2 3   -> publicações dos últimos 3 dias no TRT2

const fs = require("fs");
const BASE = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";

const tribunal = (process.argv[2] || "TRT2").toUpperCase();
const dias = Number(process.argv[3]) || 3;

const hoje = new Date();
const inicio = new Date(hoje.getTime() - dias * 864e5);
const iso = (d) => d.toISOString().slice(0, 10);

// Buscas a testar. Cada uma usa parâmetros diferentes para ver quais funcionam.
const buscas = [
  {
    nome: "Publicações recentes do tribunal",
    params: { siglaTribunal: tribunal, dataDisponibilizacaoInicio: iso(inicio), dataDisponibilizacaoFim: iso(hoje), itensPorPagina: 50, pagina: 1 },
  },
  {
    nome: "Busca por texto: requisição de pequeno valor",
    params: { siglaTribunal: tribunal, texto: "requisição de pequeno valor", dataDisponibilizacaoInicio: iso(inicio), dataDisponibilizacaoFim: iso(hoje), itensPorPagina: 50, pagina: 1 },
  },
  {
    nome: "Busca por texto: precatório",
    params: { siglaTribunal: tribunal, texto: "precatório", dataDisponibilizacaoInicio: iso(inicio), dataDisponibilizacaoFim: iso(hoje), itensPorPagina: 50, pagina: 1 },
  },
  {
    nome: "Busca por nome da parte: INSS",
    params: { nomeParte: "INSTITUTO NACIONAL DO SEGURO SOCIAL", dataDisponibilizacaoInicio: iso(inicio), dataDisponibilizacaoFim: iso(hoje), itensPorPagina: 20, pagina: 1 },
  },
];

async function chamar(params) {
  const url = `${BASE}?${new URLSearchParams(params)}`;
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const resp = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "radar-processual-teste" },
        signal: AbortSignal.timeout(60000),
      });
      const texto = await resp.text();
      if ((resp.status === 429 || resp.status >= 500) && tentativa < 4) {
        console.log(`  tentativa ${tentativa}: status ${resp.status}, tentando de novo em ${5 * tentativa}s`);
        await new Promise((r) => setTimeout(r, 5000 * tentativa));
        continue;
      }
      return { status: resp.status, texto, url };
    } catch (e) {
      if (tentativa === 4) return { status: "erro", texto: e.message, url };
      console.log(`  tentativa ${tentativa}: ${e.message}, tentando de novo`);
      await new Promise((r) => setTimeout(r, 5000 * tentativa));
    }
  }
}

function itensDe(json) {
  if (Array.isArray(json)) return json;
  for (const k of ["items", "itens", "content", "data", "comunicacoes", "resultado"]) {
    if (Array.isArray(json?.[k])) return json[k];
  }
  return [];
}

(async () => {
  const saida = {};
  for (const b of buscas) {
    console.log(`\n=== ${b.nome} ===`);
    const r = await chamar(b.params);
    console.log(`Status: ${r.status}`);
    let json = null;
    try { json = JSON.parse(r.texto); } catch { /* não é JSON */ }
    if (!json) {
      console.log(`Resposta (início): ${String(r.texto).slice(0, 300)}`);
      continue;
    }
    const itens = itensDe(json);
    const total = json.count ?? json.total ?? json.totalElements ?? itens.length;
    console.log(`Chaves da resposta: ${Object.keys(json).join(", ")}`);
    console.log(`Total informado: ${total} | itens nesta página: ${itens.length}`);
    if (itens.length) {
      console.log(`Campos de cada publicação: ${Object.keys(itens[0]).join(", ")}`);
      itens.slice(0, 3).forEach((it, i) => {
        const partes = (it.destinatarios || it.partes || []).map((d) => d.nome || d).slice(0, 4).join(" | ");
        const advs = (it.destinatarioadvogados || it.advogados || [])
          .map((a) => (a.advogado ? `${a.advogado.nome} OAB ${a.advogado.numero_oab}/${a.advogado.uf_oab}` : a.nome || a))
          .slice(0, 3).join(" | ");
        const txt = String(it.texto || it.conteudo || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
        console.log(`\n  [${i + 1}] Processo: ${it.numeroprocessocommascara || it.numero_processo || it.numeroProcesso || "?"}`);
        console.log(`      Tribunal: ${it.siglaTribunal || "?"} | Data: ${it.data_disponibilizacao || it.datadisponibilizacao || "?"} | Tipo: ${it.tipoComunicacao || it.tipoDocumento || "?"}`);
        console.log(`      Classe: ${it.nomeClasse || "?"} | Órgão: ${it.nomeOrgao || "?"}`);
        if (partes) console.log(`      Partes: ${partes}`);
        if (advs) console.log(`      Advogados: ${advs}`);
        const valor = txt.match(/R\$\s?[\d.]+,\d{2}/);
        if (valor) console.log(`      Valor citado no texto: ${valor[0]}`);
        console.log(`      Texto: ${txt.slice(0, 220)}...`);
      });
    }
    saida[b.nome] = { status: r.status, url: r.url, resposta: json };
  }
  fs.writeFileSync("resultado-djen.json", JSON.stringify(saida, null, 2), "utf8");
  console.log("\nArquivo salvo: resultado-djen.json\n");
})();
