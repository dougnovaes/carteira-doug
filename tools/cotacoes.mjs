// Carteira do Doug — atualização das cotações para a versão de celular (roda no GitHub Actions).
// Lê a lista de ativos de data/carteira.enc (decifrada com o segredo CARTEIRA_SENHA), consulta Yahoo Finance,
// Tesouro Transparente e CVM e grava data/cotacoes.enc, também cifrado. Nada é gravado em claro no repositório.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
globalThis.navigator ||= { onLine: true };
const C = require('../js/cripto.js');
require('../js/sources.js');
const Src = globalThis.Sources;
const E = require('../js/engine.js');

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const arqCarteira = path.join(raiz, 'data', 'carteira.enc'), arqCot = path.join(raiz, 'data', 'cotacoes.enc');
const senha = process.env.CARTEIRA_SENHA;
if (!senha) { console.log('Segredo CARTEIRA_SENHA não configurado; nada a fazer.'); process.exit(0); }
if (!fs.existsSync(arqCarteira)) { console.log('Ainda não há carteira publicada; nada a fazer.'); process.exit(0); }

// Qualquer erro inesperado sai sem detalhes, para não expor dados da carteira no log público.
process.on('uncaughtException', (e) => { console.log('Falha na atualização (' + (e && e.name || 'erro') + ').'); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('Falha na atualização (' + (e && e.name || 'erro') + ').'); process.exit(1); });

const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
let P;
try { P = await C.decifrar(fs.readFileSync(arqCarteira, 'utf8'), senha); }
catch { console.log('A senha do segredo CARTEIRA_SENHA não abre data/carteira.enc: confira se é a mesma usada na extensão.'); process.exit(1); }
const cods = P.codigos || [];
const out = { geradoEm: new Date().toISOString(), quotes: {}, recent: {}, dividends: {}, anuncios: [], falhas: [] };

// ações, FIIs, ETFs e BDRs (Yahoo Finance): cotação + fechamentos do último mês + proventos
for (const c of cods.filter((x) => x.yahoo)) {
  try {
    const y = await Src.yahoo(c.yahoo, '1mo', '1d');
    if (!(y.price > 0)) throw new Error('sem preço');
    const rec = y.history.slice();
    if (y.date && (!rec.length || rec[rec.length - 1][0] < y.date)) rec.push([y.date, y.price]);
    else if (y.date && rec.length && rec[rec.length - 1][0] === y.date) rec[rec.length - 1] = [y.date, y.price];
    const prev = rec.length > 1 ? rec[rec.length - 2][1] : y.prevClose;
    out.quotes[c.code] = { price: y.price, date: y.date, variation: prev ? (y.price / prev - 1) * 100 : null, src: 'yahoo' };
    out.recent[c.code] = rec;
    if (y.dividends && y.dividends.length) out.dividends[c.code] = y.dividends;
  } catch (e) { out.falhas.push(`${c.code}: ${e.message}`); }
  await Src.sleep(250);
}
// Tesouro Direto (arquivo oficial; só os últimos 40 dias vão para o celular)
const tds = Object.fromEntries(cods.filter((x) => x.tesouro).map((x) => [x.code, x.tesouro]));
if (Object.keys(tds).length) {
  try {
    const r = await Src.tesouro(tds);
    for (const c in r) { out.quotes[c] = r[c].quote; out.recent[c] = r[c].daily.slice(-40); }
    for (const c in tds) if (!r[c]) out.falhas.push(`${c}: sem dados no Tesouro Transparente`);
  } catch (e) { out.falhas.push(`Tesouro: ${e.message}`); }
}
// Fundos (CVM, informe diário): mês corrente e, na primeira semana, também o anterior
const fs_ = cods.filter((x) => x.cnpj);
if (fs_.length) {
  const ym = hoje.slice(0, 7).replace('-', '');
  const dAnt = new Date(hoje.slice(0, 7) + '-15T12:00:00Z'); dAnt.setUTCMonth(dAnt.getUTCMonth() - 1);
  const meses = +hoje.slice(8) <= 7 ? [dAnt.toISOString().slice(0, 7).replace('-', ''), ym] : [ym];
  const acc = {};
  for (const m of meses) {
    try { const r = await Src.cvmCotas(fs_.map((x) => x.cnpj), m); if (r) for (const k in r) (acc[k] ||= []).push(...r[k]); }
    catch (e) { out.falhas.push(`CVM ${m}: ${e.message}`); }
  }
  for (const c of fs_) {
    const a = (acc[c.cnpj] || []).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    if (!a.length) { out.falhas.push(`${c.code}: sem cota na CVM`); continue; }
    const last = a[a.length - 1], prev = a[a.length - 2];
    out.quotes[c.code] = { price: last[1], date: last[0], variation: prev ? (last[1] / prev[1] - 1) * 100 : null, src: 'cvm' };
    out.recent[c.code] = a;
  }
}
// Proventos anunciados (B3, Empresas Listadas: página pública, sem login), para ações e FIIs da carteira.
// O celular cruza os anúncios com as posições (E.aplicaAnuncios), como a extensão. Na hora do pregão, só uma vez
// a cada 6 horas (às 13h e às 19h de Brasília, mais a rodada da noite), para não pesar no site da B3.
const horaBR = +new Date(Date.now() - 3 * 3600e3).toISOString().slice(11, 13);
if ([13, 19, 20].includes(horaBR) || process.env.ANUNCIOS === '1') {
  const cat = (c) => ((P.S.assets || {})[c] || {}).cat;
  const alvo = cods.filter((x) => x.yahoo && ['acao', 'fii'].includes(cat(x.code)) && /^[A-Z]{4}\d{1,2}$/.test(x.code));
  const cache = {}; let seguidas = 0, ok = 0;
  for (const c of alvo) {
    if (seguidas >= 3) { out.falhas.push('B3 (anúncios): três falhas seguidas, rodada encerrada'); break; }
    const url = E.b3ListadosUrl(c.code, cat(c.code));
    try {
      if (!cache[url]) {
        const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        cache[url] = await r.json();
        await Src.sleep(400);
      }
      out.anuncios.push(...E.b3Anuncios(cache[url], c.code, cat(c.code))); seguidas = 0; ok++;
    } catch (e) { seguidas++; out.falhas.push(`${c.code}: anúncios da B3 (${e.message})`); }
  }
  out.anunciosEm = new Date().toISOString();
  console.log(`Anúncios da B3: ${ok} de ${alvo.length} ativos consultados.`);
} else {
  // fora desses horários, mantém os anúncios da última consulta
  try { const ant = await C.decifrar(fs.readFileSync(arqCot, 'utf8'), senha); if (ant && ant.anuncios) { out.anuncios = ant.anuncios; out.anunciosEm = ant.anunciosEm; } } catch { /* sem arquivo anterior */ }
}
fs.writeFileSync(arqCot, await C.cifrar(out, senha));
// O repositório é público e os registros do Actions também: só números vão para o log; os nomes dos ativos com falha ficam no arquivo cifrado.
console.log(`Cotações: ${Object.keys(out.quotes).length} de ${cods.length} ativos; ${out.falhas.length} falha(s).`);
