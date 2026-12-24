// Fontes públicas de dados de mercado — nenhuma depende de conta ou login:
//  • Yahoo Finance (cotações, histórico mensal, desdobramentos e dividendos de ativos da B3)
//  • Tesouro Transparente (preços oficiais do Tesouro Direto)
//  • Banco Central / SGS (CDI e IPCA)
//  • CVM / Dados Abertos (cota diária dos fundos de investimento, informe diário)
// Tudo o que é baixado fica guardado localmente; o aplicativo funciona off-line com os últimos dados.
(function (root) {
  'use strict';
  const S = {};
  S.isExtension = !!(root.chrome && chrome.runtime && chrome.runtime.id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  S.sleep = sleep;
  S.online = () => navigator.onLine !== false;

  async function get(url, as = 'json') {
    if (!S.online()) throw new Error('sem conexão');
    const r = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).host}`);
    return as === 'json' ? r.json() : r.text();
  }
  const isoTs = (ts) => new Date(ts * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 10);

  // ---------- Yahoo Finance ----------
  S.yahooSymbol = (code, asset) => {
    if (asset && asset.yahoo) return asset.yahoo;
    if (/^[A-Z]{4}\d{1,2}$/.test(code)) return code + '.SA';
    return null;
  };
  // Devolve { price, prevClose, date, history:[[AAAA-MM-DD, fechamento]], splits:[{date, factor}], dividends:[{date, value}] }
  S.yahoo = async function (symbol, range = '1d', interval = '1d') {
    const hosts = ['query1', 'query2'];
    let lastErr;
    for (const h of hosts) {
      try {
        const j = await get(`https://${h}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&events=div%2Csplit&includeAdjustedClose=false`);
        const res = j && j.chart && j.chart.result && j.chart.result[0];
        if (!res) throw new Error((j.chart && j.chart.error && j.chart.error.description) || 'sem dados');
        const m = res.meta || {};
        const ts = res.timestamp || [];
        const cl = (res.indicators && res.indicators.quote && res.indicators.quote[0] && res.indicators.quote[0].close) || [];
        const history = [];
        for (let i = 0; i < ts.length; i++) if (cl[i] != null) history.push([isoTs(ts[i]), +cl[i].toFixed(6)]);
        const ev = res.events || {};
        const splits = Object.values(ev.splits || {}).map((s) => ({ date: isoTs(s.date), factor: s.numerator / s.denominator, ratio: s.splitRatio }));
        const dividends = Object.values(ev.dividends || {}).map((d) => ({ date: isoTs(d.date), value: d.amount }));
        return { price: m.regularMarketPrice, prevClose: m.chartPreviousClose ?? m.previousClose, date: m.regularMarketTime ? isoTs(m.regularMarketTime) : null, history, splits, dividends };
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  };

  // Cotação atual e fechamentos diários do último mês: o histórico guardado é completado a cada atualização, para
  // que gráficos e patrimônio acompanhem o mercado dia a dia (e não só quando o histórico de 10 anos é baixado).
  S.quote = async function (code, asset) {
    const sym = S.yahooSymbol(code, asset);
    if (!sym) return null;
    const y = await S.yahoo(sym, '1mo', '1d');
    if (!(y.price > 0)) return null;
    const recent = y.history.slice();
    if (y.date && (!recent.length || recent[recent.length - 1][0] < y.date)) recent.push([y.date, y.price]);
    else if (y.date && recent.length && recent[recent.length - 1][0] === y.date) recent[recent.length - 1] = [y.date, y.price];
    const prev = recent.length > 1 ? recent[recent.length - 2][1] : y.prevClose;
    return { price: y.price, date: y.date, variation: prev ? (y.price / prev - 1) * 100 : null, src: 'yahoo', recent, dividends: y.dividends };
  };

  // Histórico mensal (fechamento do último pregão de cada mês) + eventos de desdobramento e dividendos.
  S.history = async function (code, asset) {
    const sym = S.yahooSymbol(code, asset);
    if (!sym) return null;
    // diário dos últimos 10 anos (para a rentabilidade por cotas); o mensal é o último pregão de cada mês
    const y = await S.yahoo(sym, '10y', '1d');
    const byMonth = new Map();
    // antes dos 10 anos do diário, o mensal desde o início da negociação (para "Desde o início" nos gráficos do ativo)
    let splits = y.splits || [], dividends = y.dividends || [];
    try {
      const m = await S.yahoo(sym, 'max', '1mo');
      const ini = y.history.length ? y.history[0][0].slice(0, 7) : '9999';
      for (const [d, p] of m.history) if (d.slice(0, 7) < ini) byMonth.set(d.slice(0, 7), [d, p]);
      const d0 = y.history.length ? y.history[0][0] : '9999';
      splits = [...(m.splits || []).filter((x) => x.date < d0), ...splits];
      dividends = [...(m.dividends || []).filter((x) => x.date < d0), ...dividends];
    } catch (e) { /* fica só o diário dos últimos 10 anos */ }
    for (const [d, p] of y.history) byMonth.set(d.slice(0, 7), [d, p]);
    return { history: [...byMonth.values()], daily: y.history, splits, dividends };
  };

  // ---------- Tesouro Direto (Tesouro Transparente) ----------
  S.TESOURO_URL = 'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/PrecoTaxaTesouroDireto.csv';
  const TD_TYPES = { ipca: 'Tesouro IPCA+', 'ipca-juros': 'Tesouro IPCA+ com Juros Semestrais', prefixado: 'Tesouro Prefixado', 'prefixado-juros': 'Tesouro Prefixado com Juros Semestrais', selic: 'Tesouro Selic', igpm: 'Tesouro IGPM+ com Juros Semestrais' };
  // Identifica tipo e vencimento a partir do código (ex.: tesouro-ipca-2029) e da data de vencimento do ativo.
  S.tesouroKey = function (code, asset) {
    const m = code.match(/^tesouro-(.+)-(\d{4})$/);
    if (!m) return null;
    const tipo = TD_TYPES[m[1]] || null;
    const venc = asset && asset.venc ? asset.venc : null; // dd/mm/aaaa
    return tipo ? { tipo, ano: m[2], venc } : null;
  };
  // Baixa o arquivo oficial uma vez e extrai preços (PU de venda/resgate) dos títulos pedidos.
  S.tesouro = async function (wanted, url) {
    const txt = await get(url || S.TESOURO_URL, 'text');
    const lines = txt.split(/\r?\n/);
    const head = lines[0].split(';');
    const iT = head.findIndex((h) => /Tipo/i.test(h)), iV = head.findIndex((h) => /Vencimento/i.test(h)), iB = head.findIndex((h) => /Data Base/i.test(h));
    let iP = head.findIndex((h) => /PU Venda Manh/i.test(h)); if (iP < 0) iP = head.findIndex((h) => /PU Base/i.test(h));
    const out = {};
    for (const [code, k] of Object.entries(wanted)) out[code] = [];
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(';');
      if (c.length < 4) continue;
      for (const [code, k] of Object.entries(wanted)) {
        if (c[iT] !== k.tipo) continue;
        if (k.venc ? c[iV] !== k.venc : !c[iV].endsWith(k.ano)) continue;
        const [d, mo, y] = c[iB].split('/');
        const pu = parseFloat(c[iP].replace('.', '').replace(',', '.'));
        if (pu > 0) out[code].push([`${y}-${mo}-${d}`, pu]);
      }
    }
    const res = {};
    for (const code in out) {
      const arr = out[code].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      if (!arr.length) continue;
      const byMonth = new Map(); for (const x of arr) byMonth.set(x[0].slice(0, 7), x);
      const last = arr[arr.length - 1], prev = arr[arr.length - 2];
      res[code] = { history: [...byMonth.values()], daily: arr, quote: { price: last[1], date: last[0], variation: prev ? (last[1] / prev[1] - 1) * 100 : null, src: 'tesouro' } };
    }
    return res;
  };


  // ---------- Fundos de investimento (CVM, informe diário) ----------
  // Um arquivo ZIP por mês (≈ 10 MB, com todos os fundos do país). O ZIP é descompactado em fluxo, linha a linha,
  // guardando só as linhas dos CNPJs pedidos. Formatos antigo (CNPJ_FUNDO) e novo (CNPJ_FUNDO_CLASSE) são aceitos.
  S.CVM_URL = (ym) => `https://dados.cvm.gov.br/dados/FI/DOC/INF_DIARIO/DADOS/inf_diario_fi_${ym}.zip`;
  S.cvmCotas = async function (cnpjs, ym) {
    if (!S.online()) throw new Error('sem conexão');
    const r = await fetch(S.CVM_URL(ym), { credentials: 'omit', cache: 'no-store' });
    if (r.status === 404) return null; // mês ainda não publicado
    if (!r.ok) throw new Error(`HTTP ${r.status} em dados.cvm.gov.br`);
    const buf = new Uint8Array(await r.arrayBuffer());
    const dv = new DataView(buf.buffer);
    if (dv.getUint32(0, true) !== 0x04034b50) throw new Error('arquivo da CVM não é ZIP');
    const metodo = dv.getUint16(8, true), nlen = dv.getUint16(26, true), xlen = dv.getUint16(28, true);
    let size = dv.getUint32(18, true);
    if (!size) { let e = buf.length - 22; while (e > 0 && dv.getUint32(e, true) !== 0x06054b50) e--; const cd = dv.getUint32(e + 16, true); size = dv.getUint32(cd + 20, true); }
    const ini = 30 + nlen + xlen;
    let stream = new Blob([buf.subarray(ini, ini + size)]).stream();
    if (metodo === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    const rd = stream.pipeThrough(new TextDecoderStream('latin1')).getReader();
    const want = cnpjs.map((c) => String(c).trim()).filter(Boolean);
    const out = {}; for (const c of want) out[c] = [];
    let resto = '';
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      const linhas = (resto + value).split('\n'); resto = linhas.pop();
      for (const l of linhas) {
        const cnpj = want.find((w) => l.includes(w)); if (!cnpj) continue;
        const c = l.split(';');
        const iD = c.findIndex((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
        if (c[1] !== cnpj && c[2] !== cnpj) continue;
        if (iD === 3 && c[2]) continue; // linha de subclasse: fica a da classe
        const q = parseFloat(c[iD + 2]);
        if (iD >= 0 && q > 0) out[cnpj].push([c[iD], q]);
      }
    }
    for (const c in out) out[c].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return out;
  };

  // Selic acumulada no mês (% a.m.), série 4390 do Banco Central — usada nos juros de mora do DARF
  S.selicMensal = async function (from) {
    const br = (iso) => iso.split('-').reverse().join('/');
    const j = await get(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.4390/dados?formato=json&dataInicial=${br(from)}&dataFinal=${br(new Date().toISOString().slice(0, 10))}`);
    return Object.fromEntries(j.map((x) => { const [, m, y] = x.data.split('/'); return [`${y}-${m}`, parseFloat(x.valor)]; }));
  };

  // ---------- Índices ----------
  S.benchmarks = async function (start) {
    const br = (iso) => iso.split('-').reverse().join('/');
    const end = new Date().toISOString().slice(0, 10);
    const out = {};
    const sgs = async (serie, from) => {
      // a API do BCB limita consultas de séries diárias a 10 anos por chamada
      const res = [];
      let a = from;
      while (a <= end) {
        const b = String(+a.slice(0, 4) + 9) + a.slice(4); const bb = b < end ? b : end;
        const j = await get(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados?formato=json&dataInicial=${br(a)}&dataFinal=${br(bb)}`);
        for (const x of j) { const [d, m, y] = x.data.split('/'); res.push([`${y}-${m}-${d}`, parseFloat(x.valor)]); }
        a = String(+bb.slice(0, 4) + 1) + '-01-01';
      }
      return res;
    };
    out.daily = {};
    try {
      const m = {}, dd = [];
      for (const [d, v] of await sgs(12, start)) { const k = d.slice(0, 7); m[k] = (m[k] || 1) * (1 + v / 100); dd.push([d, v / 100]); }
      out.daily.CDI = dd; // taxa de cada dia útil
      out.CDI = Object.entries(m).map(([k, f]) => [k, f - 1]);
    } catch (e) { out.CDIerr = String(e.message || e); }
    try { out.IPCA = (await sgs(433, start)).map(([d, v]) => [d.slice(0, 7), v / 100]); } catch (e) { out.IPCAerr = String(e.message || e); }
    for (const [name, syms] of [['IBOV', ['^BVSP']], ['IFIX', ['IFIX.SA', 'XFIX11.SA']], ['S&P 500 (IVVB11)', ['IVVB11.SA']]]) {
      for (const sym of syms) {
        try {
          const y = await S.yahoo(sym, 'max', '1mo');
          const byM = new Map(); for (const [d, p] of y.history) byM.set(d.slice(0, 7), p);
          const arr = [...byM.entries()]; const r = [];
          for (let i = 1; i < arr.length; i++) r.push([arr[i][0], arr[i][1] / arr[i - 1][1] - 1]);
          if (r.length) { out[name] = r; out[name + 'src'] = sym; delete out[name + 'err']; break; }
        } catch (e) { out[name + 'err'] = String(e.message || e); }
        await sleep(300);
      }
    }
    // séries diárias do Ibovespa e do IFIX (fechamento de cada pregão), para o gráfico acompanhar a carteira dia a dia
    for (const [name, sym] of [['IBOV', '^BVSP'], ['IFIX', out.IFIXsrc || 'IFIX.SA']]) {
      try {
        const y = await S.yahoo(sym, '10y', '1d');
        out.daily[name] = y.history.filter(([d]) => d >= start).map(([d, p]) => [d, +p.toFixed(2)]);
      } catch (e) { /* fica só a série mensal */ }
      await sleep(300);
    }
    return out;
  };

  root.Sources = S;
})(window);
