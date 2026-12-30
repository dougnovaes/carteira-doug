/* Carteira do Doug — navegador de períodos dos gráficos (o mesmo arquivo na extensão e no app do celular).
 *
 * O que monta, em cada gráfico com eixo de tempo:
 *  - botões de período (1m, 3m, 6m, Ano, 1a, 2a, 5a, Tudo, Corte e, nos ativos, 1ª op.);
 *  - um campo de datas editável que mostra sempre o trecho visível ("23/10/2024 → 01/11/2025");
 *  - embaixo do gráfico, uma miniatura de todas as séries do período inteiro, com o trecho visível sombreado, duas
 *    alças, arrasto do meio para deslocar o trecho, clique fora para levá-lo até ali e uma barra de rolagem fina.
 * O que não faz, de propósito: não arrasta o gráfico ao clicar e segurar nele, nem dá zoom pela rodinha do mouse;
 * clicar e segurar continua selecionando um trecho para ver a variação (rangeSelect, no app).
 * Nos gráficos de retorno, as séries marcadas recomeçam em 0 % no início do trecho (rebase).
 *
 * Uso:  const op = Nav.opcao(opcaoDoGrafico, cfg)  → acrescenta miniatura, eixos e controle de zoom à opção;
 *       Nav.ligar(chart, el, cfg)                 → cria a barra de botões e datas e liga os eventos (uma vez só).
 * cfg = { chave, tipo: 'tempo'|'categoria', datas?: [...] (eixo de categorias: uma data ISO por posição),
 *         botoes?: [...], op?: 'AAAA-MM-DD', rebase?: [ids de séries], mini?: [ids na miniatura], reiniciar?: bool, altLegenda?: px, padrao?: 'tudo'|'op'|'1a'..., compacto?: bool,
 *         aoMudar?: (de, ate) => void }
 */
(function (raiz) {
  'use strict';
  const Nav = {};

  // ---------- funções puras (testadas em Node) ----------
  const iso = (d) => d.toISOString().slice(0, 10);
  const pIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  // m meses antes de uma data (mesmo dia; último dia do mês quando o dia não existe)
  Nav.mesesAntes = function (data, m) {
    const d = pIso(data), alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - m, 1));
    const ult = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(d.getUTCDate(), ult)); return iso(alvo);
  };
  Nav.BOTOES = [
    { k: '1m', l: '1m', t: 'Último mês' }, { k: '3m', l: '3m', t: 'Últimos 3 meses' }, { k: '6m', l: '6m', t: 'Últimos 6 meses' },
    { k: 'ano', l: 'Ano', t: 'Desde 1º de janeiro' }, { k: '1a', l: '1a', t: 'Último ano' }, { k: '2a', l: '2a', t: 'Últimos 2 anos' },
    { k: '5a', l: '5a', t: 'Últimos 5 anos' }, { k: 'tudo', l: 'Tudo', t: 'Desde o início' },
    { k: 'corte', l: 'Corte', t: 'Desde o primeiro dia da série mais nova do gráfico (período comum a todas)' },
    { k: 'op', l: '1ª op.', t: 'Desde a sua primeira operação no ativo' },
  ];
  // [de, ate] de um botão; lim = { ini, fim, corte?, op? } (datas ISO dos dados); o resultado fica dentro dos dados
  Nav.intervalo = function (k, lim) {
    const { ini, fim } = lim; let de = ini;
    const meses = { '1m': 1, '3m': 3, '6m': 6, '1a': 12, '2a': 24, '5a': 60 }[k];
    if (meses) de = Nav.mesesAntes(fim, meses);
    else if (k === 'ano') de = fim.slice(0, 4) + '-01-01';
    else if (k === 'corte') de = lim.corte || ini;
    else if (k === 'op') de = lim.op || ini;
    if (de < ini) de = ini;
    if (de > fim) de = fim;
    return [de, fim];
  };
  // qual botão corresponde a um trecho (para destacá-lo); null quando o trecho foi ajustado à mão
  // pref: o botão escolhido por último; em empate (dados curtos: "2a", "5a" e "Tudo" dão o mesmo trecho), fica ele
  Nav.botaoDe = function (de, ate, lim, ks, folga = 3, pref = null) {
    if (Math.abs(Nav.dias(ate, lim.fim)) > folga) return null;
    if (pref && ks.includes(pref) && Math.abs(Nav.dias(Nav.intervalo(pref, lim)[0], de)) <= folga) return pref;
    // o botão de início mais próximo (no fim de dezembro, "Ano" e "1a" quase coincidem)
    let melhor = null, dm = Infinity;
    for (const k of ks) { const [a] = Nav.intervalo(k, lim); const d = Math.abs(Nav.dias(a, de)); if (d <= folga && d < dm) { melhor = k; dm = d; } }
    return melhor;
  };
  Nav.dias = (a, b) => Math.round((pIso(b) - pIso(a)) / 864e5);
  // primeiro dia com valor de uma série ([[data, valor], ...] ou { data, valores })
  Nav.primeiraData = function (pontos) {
    for (const p of pontos || []) { const v = Array.isArray(p) ? p[1] : p && p.value != null ? (Array.isArray(p.value) ? p.value[1] : p.value) : p; if (v != null && v !== '-' && isFinite(v)) return Array.isArray(p) ? p[0] : (p && Array.isArray(p.value) ? p.value[0] : null); }
    return null;
  };
  // "Corte": o primeiro dia da série que começa por último (período em que todas as séries têm dados)
  Nav.corte = function (listaDeSeries) {
    let c = null;
    for (const s of listaDeSeries) { const d = Nav.primeiraData(s); if (d && (!c || d > c)) c = d; }
    return c;
  };
  // rebase de um retorno acumulado (fração: 0,12 = 12 %): recomeça em 0 no primeiro ponto com valor a partir de "de"
  Nav.rebase = function (pontos, de) {
    let base = null;
    for (const [d, v] of pontos) { if (d >= de && v != null && isFinite(v)) { base = v; break; } }
    if (base == null) return pontos.map(([d]) => [d, null]);
    return pontos.map(([d, v]) => [d, v == null || !isFinite(v) ? null : (1 + v) / (1 + base) - 1]);
  };
  Nav.fmt = (s) => (s ? s.split('-').reverse().join('/') : '');
  Nav.ler = function (txt) { // dd/mm/aaaa → ISO (ou null)
    const m = String(txt || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? iso(d) : null;
  };

  // ---------- opção do gráfico (ECharts 5) ----------
  const ALT_NAV = 44, ALT_BARRA = 10; // px da miniatura e da barra de rolagem
  // acrescenta miniatura (grade 1), eixos e o controle de zoom; não mexe nas séries originais
  Nav.opcao = function (op, cfg) {
    const o = { ...op };
    const grids = [].concat(o.grid || {});
    // legenda embaixo: a miniatura fica entre o gráfico e a legenda
    // altLegenda: altura da legenda em px, quando ela ocupa mais de uma linha (telas estreitas)
    const leg = [].concat(o.legend || [])[0], off = cfg && cfg.altLegenda != null ? cfg.altLegenda : leg && leg.bottom != null ? 26 : 0;
    const g0 = { ...grids[0] }; g0.bottom = (typeof g0.bottom === 'number' ? g0.bottom : 30) + ALT_NAV + ALT_BARRA + 18 + (cfg && cfg.altLegenda != null ? Math.max(0, cfg.altLegenda - 26) : 0);
    o.grid = [g0, { left: g0.left ?? 50, right: g0.right ?? 20, bottom: ALT_BARRA + 10 + off, height: ALT_NAV, show: false }];
    const xs = [].concat(o.xAxis || {}), ys = [].concat(o.yAxis || {});
    const x0 = xs[0];
    const xMini = { ...x0, gridIndex: 1, show: false, min: null, max: null, axisPointer: { show: false } };
    o.xAxis = [...xs, xMini];
    o.yAxis = [...ys, { type: 'value', gridIndex: 1, show: false, scale: true }];
    const iX = o.xAxis.length - 1, iY = o.yAxis.length - 1;
    const series = [].concat(o.series || []);
    const mini = series.filter((s) => (s.type === 'line' || s.type === 'bar') && (!cfg || !cfg.mini || cfg.mini.includes(s.id || s.name))).map((s) => ({
      id: `nav:${s.id || s.name}`, name: s.name, type: 'line', xAxisIndex: iX, yAxisIndex: iY, data: s.data,
      symbol: 'none', silent: true, animation: false, tooltip: { show: false }, lineStyle: { width: 1, opacity: 0.8 },
      color: s.color || (s.itemStyle && s.itemStyle.color) || (s.lineStyle && s.lineStyle.color), areaStyle: s.type === 'bar' ? { opacity: 0.25 } : undefined,
      stack: s.stack ? `nav:${s.stack}` : undefined, z: 1,
    }));
    o.series = [...series, ...mini];
    o.dataZoom = [{
      type: 'slider', id: 'nav', xAxisIndex: [0], filterMode: 'weakFilter', // o eixo vertical se reajusta ao trecho visível
      bottom: ALT_BARRA + 10 + off, height: ALT_NAV, showDataShadow: false, showDetail: false, brushSelect: false, // arrastar o meio do trecho o desloca
      backgroundColor: 'rgba(0,0,0,0)', borderColor: 'rgba(128,128,128,.35)', fillerColor: 'rgba(77,141,255,.18)',
      handleSize: cfg && cfg.compacto ? '120%' : '100%', handleStyle: { color: '#d8dee9', borderColor: '#7b8794' },
      labelFormatter: '', realtime: true, zoomLock: false,
    }];
    // as séries da miniatura não entram na legenda como itens a mais (mesmo nome: a legenda liga e desliga as duas)
    return o;
  };

  // O ECharts lê 'AAAA-MM-DD' como meia-noite no fuso do navegador: as conversões do eixo usam a hora local
  const ms = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const isoL = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const somaDias = (s, n) => { const [y, m, d] = s.split('-').map(Number); return isoL(new Date(y, m - 1, d + n).getTime()); };

  // ---------- barra de botões e datas, eventos ----------
  const estado = {}; // trecho escolhido por gráfico, guardado enquanto o app estiver aberto
  Nav.estado = estado;
  // datas do eixo: tempo → valores do eixo; categorias → cfg.datas[i]
  function limites(chart, cfg) {
    const op = chart.getOption();
    const iX = op.xAxis.length - 1;
    let ini = null, fim = null; const listas = [];
    for (const s of op.series) {
      // séries retiradas (ex.: "Provisionado" ao desmarcar) podem deixar buracos (null) na opção
      if (!s || !String(s.id || '').startsWith('nav:') || s.xAxisIndex !== iX) continue;
      const pts = (s.data || []).map((p, i) => cfg.tipo === 'categoria' ? [cfg.datas[i], Array.isArray(p) ? p[1] : p && p.value != null ? p.value : p] : Array.isArray(p) ? p : [p && p.value && p.value[0], p && p.value && p.value[1]]);
      listas.push(pts);
      for (const [d, v] of pts) if (d && v != null && v !== '-') { if (!ini || d < ini) ini = d; if (!fim || d > fim) fim = d; }
    }
    return { ini, fim, corte: Nav.corte(listas), op: cfg.op || null };
  }
  function trechoAtual(chart, cfg) {
    const dz = (chart.getOption().dataZoom || [])[0] || {};
    if (cfg.tipo === 'categoria') {
      const n = cfg.datas.length, a = Math.max(0, Math.round(dz.startValue ?? (dz.start / 100) * (n - 1))), b = Math.min(n - 1, Math.round(dz.endValue ?? (dz.end / 100) * (n - 1)));
      return [cfg.datas[a], cfg.datas[b]];
    }
    const a = dz.startValue, b = dz.endValue;
    // arredonda para a meia-noite mais próxima (o controle devolve o valor com erro de frações de segundo)
    return [a != null ? isoL(a + 432e5) : null, b != null ? isoL(b + 432e5) : null];
  }
  function aplicar(chart, cfg, de, ate) {
    let sv = de, ev = ate;
    if (cfg.tipo === 'categoria') {
      const idx = (d, fimDoTrecho) => { let i = cfg.datas.findIndex((x) => x >= d); if (i < 0) i = cfg.datas.length - 1; if (fimDoTrecho && cfg.datas[i] > d && i > 0) i--; return i; };
      sv = idx(de, false); ev = idx(ate, true);
    } else { sv = ms(de); ev = ms(ate); }
    chart.dispatchAction({ type: 'dataZoom', dataZoomId: 'nav', startValue: sv, endValue: ev });
  }
  // rebase das séries de retorno pelo início do trecho
  function rebasear(chart, cfg, de) {
    if (!cfg.rebase || !cfg.rebase.length) return;
    // os dados originais (sem rebase) vêm do app por Nav.originais, a cada vez que ele monta as séries
    const orig = chart.__navOrig || {};
    const atual = [];
    for (const id of cfg.rebase) {
      if (!orig[id]) continue;
      // escala 100: valores em porcentagem (12 = 12 %); a conta do rebase é feita em fração
      const k = cfg.escala || 1;
      const pts = orig[id].map((p, i) => { const [d, v] = cfg.tipo === 'categoria' ? [cfg.datas[i], Array.isArray(p) ? p[1] : p] : p; return [d, v == null ? null : v / k]; });
      const r = Nav.rebase(pts, de).map(([d, v]) => [d, v == null ? null : +(v * k).toFixed(k === 1 ? 6 : 2)]);
      atual.push({ id, data: cfg.tipo === 'categoria' ? r.map((x) => x[1]) : r });
    }
    if (atual.length) chart.setOption({ series: atual }, { lazyUpdate: true, silent: true });
  }
  // linhas em degrau (preço médio etc.): o filtro do trecho descarta o último ponto antes do início e a linha sumiria até
  // a próxima mudança; um ponto sem marca no início do trecho ("__corte") mantém o degrau visível
  Nav.bordaDegraus = function (chart, de) {
    const op = chart.getOption(), upd = [];
    const val = (x) => (x && x.value !== undefined ? x.value : x);
    const dt = (x) => { const v = val(x); if (!v || v[0] == null) return null; return typeof v[0] === 'number' ? isoL(v[0]) : String(v[0]).slice(0, 10); };
    for (const sr of op.series) {
      if (!sr || !sr.step || String(sr.id).startsWith('nav:') || !Array.isArray(sr.data)) continue;
      const d = sr.data.filter((x) => !(x && x.name === '__corte'));
      let k = -1; for (let i = 0; i < d.length; i++) { const t = dt(d[i]); if (t && t <= de) k = i; }
      const v = k >= 0 ? val(d[k]) : null, prox = k >= 0 && d[k + 1] ? dt(d[k + 1]) : null;
      const extra = v && v[1] != null && prox && prox > de && dt(d[k]) < de ? [{ value: [de, v[1]], symbol: 'none', name: '__corte' }] : [];
      if (!extra.length && d.length === sr.data.length) continue;
      upd.push({ id: sr.id, data: [...d.slice(0, k + 1), ...extra, ...d.slice(k + 1)] });
    }
    if (upd.length) chart.setOption({ series: upd }, { lazyUpdate: true, silent: true });
  };
  // chamada pelo app sempre que os dados de uma série de retorno mudarem (antes do setOption): guarda os originais
  Nav.originais = function (chart, seriesPorId) { chart.__navOrig = { ...(chart.__navOrig || {}), ...seriesPorId }; };

  Nav.ligar = function (chart, el, cfg) {
    const ks = (cfg.botoes || ['1m', '3m', '6m', 'ano', '1a', '2a', '5a', 'tudo', 'corte']).concat(cfg.op ? ['op'] : []);
    let barra = el.previousElementSibling && el.previousElementSibling.classList.contains('nav-barra') ? el.previousElementSibling : null;
    if (!barra) {
      barra = document.createElement('div'); barra.className = 'nav-barra' + (cfg.compacto ? ' compacto' : '');
      el.parentNode.insertBefore(barra, el);
    }
    barra.innerHTML = `<div class="nav-botoes">${ks.map((k) => { const b = Nav.BOTOES.find((x) => x.k === k); return `<button type="button" data-k="${k}" title="${b.t}">${b.l}</button>`; }).join('')}</div>`
      + `<div class="nav-datas" title="Trecho visível — digite as datas e tecle Enter"><input class="nav-de" inputmode="numeric" maxlength="10" aria-label="Início do trecho"> → <input class="nav-ate" inputmode="numeric" maxlength="10" aria-label="Fim do trecho"></div>`;
    const inDe = barra.querySelector('.nav-de'), inAte = barra.querySelector('.nav-ate');
    let ultimo = null; // botão escolhido por último (ou o do trecho inicial)
    // botões que não mudariam nada ficam desativados (como no Highcharts): o período passa do começo dos dados e daria o
    // mesmo trecho de "Tudo", ou não há dados. Vale para todos os gráficos e os dois apps.
    const desativa = (lim) => barra.querySelectorAll('button').forEach((b) => {
      const k = b.dataset.k;
      b.disabled = !lim.ini || lim.ini === lim.fim || (k !== 'tudo' && Nav.intervalo(k, lim)[0] <= lim.ini);
    });
    const mostra = () => {
      const lim = limites(chart, cfg); desativa(lim); if (!lim.ini) return;
      let [de, ate] = trechoAtual(chart, cfg); de = de || lim.ini; ate = ate || lim.fim;
      if (document.activeElement !== inDe) inDe.value = Nav.fmt(de);
      if (document.activeElement !== inAte) inAte.value = Nav.fmt(ate);
      const k = Nav.botaoDe(de, ate, lim, ks, cfg.tipo === 'categoria' ? 31 : 3, ultimo);
      barra.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
      estado[cfg.chave] = { de, ate, k };
      rebasear(chart, cfg, de);
      if (cfg.aoMudar) cfg.aoMudar(de, ate);
    };
    barra.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const lim = limites(chart, cfg); if (!lim.ini) return;
      ultimo = b.dataset.k; const [de, ate] = Nav.intervalo(b.dataset.k, lim); aplicar(chart, cfg, de, ate);
    }));
    const digitou = () => {
      const lim = limites(chart, cfg); let de = Nav.ler(inDe.value), ate = Nav.ler(inAte.value);
      if (!de || !ate) { mostra(); return; }
      if (de > ate) [de, ate] = [ate, de];
      aplicar(chart, cfg, de < lim.ini ? lim.ini : de, ate > lim.fim ? lim.fim : ate);
    };
    [inDe, inAte].forEach((i) => { i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } }); i.addEventListener('change', digitou); });
    // barra de rolagem fina sob a miniatura: o polegar tem o tamanho do trecho e, arrastado, desloca-o
    const rolagem = () => {
      let r; try { r = chart.getModel().getComponent('grid', 1).coordinateSystem.getRect(); } catch (e) { return; }
      const [s0, s1] = chart.getModel().getComponent('dataZoom', 0).getPercentRange(); // percentuais efetivos do trecho
      const y = r.y + r.height + 6, w = Math.max(18, (r.width * (s1 - s0)) / 100), x = r.x + (r.width * s0) / 100;
      chart.setOption({ graphic: [
        { id: 'nav-trilho', type: 'rect', silent: true, z: 5, shape: { x: r.x, y, width: r.width, height: ALT_BARRA - 2, r: 4 }, style: { fill: 'rgba(128,128,128,.14)' } },
        { id: 'nav-polegar', type: 'rect', z: 6, cursor: 'grab', draggable: 'horizontal', shape: { x: 0, y, width: w, height: ALT_BARRA - 2, r: 4 }, x: Math.min(x, r.x + r.width - w), y: 0, style: { fill: 'rgba(150,160,175,.55)' },
          ondrag() { const g = chart.getModel().getComponent('grid', 1).coordinateSystem.getRect(); const ww = this.shape.width; const nx = Math.max(g.x, Math.min(g.x + g.width - ww, this.x)); this.x = nx; const ini = ((nx - g.x) / g.width) * 100; chart.dispatchAction({ type: 'dataZoom', dataZoomId: 'nav', start: ini, end: ini + (ww / g.width) * 100 }); } },
      ] }, { lazyUpdate: false, silent: true });
    };
    if (chart.__navDZ) chart.off('datazoom', chart.__navDZ);
    // disjuntor: se os eventos de trecho dispararem em laço (mais de 200 em 1 s), a barra para de reagir e avisa no console
    let n = 0, t0 = Date.now();
    chart.__navDZ = () => {
      const t = Date.now(); if (t - t0 > 1000) { t0 = t; n = 0; }
      if (++n > 200) { if (n === 201) console.error('Barra de períodos: eventos em laço, interrompidos', cfg.chave); return; }
      mostra(); rolagem();
    };
    chart.on('datazoom', chart.__navDZ);

    // clique na miniatura fora do trecho: leva o trecho (mesmo tamanho) até ali
    const zr = chart.getZr();
    if (chart.__navClique) zr.off('click', chart.__navClique);
    chart.__navClique = (e) => {
      const op = chart.getOption(), iX = op.xAxis.length - 1;
      const r = chart.getModel().getComponent('grid', 1).coordinateSystem.getRect();
      if (e.offsetY < r.y || e.offsetY > r.y + r.height || e.offsetX < r.x || e.offsetX > r.x + r.width) return;
      const v = chart.convertFromPixel({ xAxisIndex: iX }, e.offsetX);
      const lim = limites(chart, cfg); const [de, ate] = trechoAtual(chart, cfg);
      if (!de || !ate) return;
      const alvo = cfg.tipo === 'categoria' ? cfg.datas[Math.max(0, Math.min(cfg.datas.length - 1, Math.round(v)))] : isoL(v);
      if (alvo >= de && alvo <= ate) return; // dentro do trecho: as alças e o arrasto cuidam
      const meio = Math.round(Nav.dias(de, ate) / 2);
      let a = somaDias(alvo, -meio), b = somaDias(alvo, meio);
      if (a < lim.ini) { b = somaDias(b, Nav.dias(a, lim.ini)); a = lim.ini; }
      if (b > lim.fim) { a = somaDias(a, -Nav.dias(lim.fim, b)); b = lim.fim; if (a < lim.ini) a = lim.ini; }
      aplicar(chart, cfg, a, b);
    };
    zr.on('click', chart.__navClique);
    // trecho inicial: o guardado nesta sessão, ou o padrão do gráfico
    const lim = limites(chart, cfg);
    if (lim.ini) {
      // reiniciar: o app trocou o eixo (ex.: por mês → por ano) e o trecho volta ao padrão, mesmo que um evento do
      // desenho anterior o tenha guardado de novo
      const g = cfg.reiniciar ? null : estado[cfg.chave];
      ultimo = g ? g.k || null : cfg.padrao || 'tudo';
      const [de, ate] = g ? (g.k ? Nav.intervalo(g.k, lim) : [g.de < lim.ini ? lim.ini : g.de, g.ate > lim.fim ? lim.fim : g.ate]) : Nav.intervalo(cfg.padrao || 'tudo', lim);
      aplicar(chart, cfg, de, ate);
      mostra(); rolagem();
    }
  };
  // para o rangeSelect do app: o clique e arrasto só vale dentro do gráfico principal (fora dele está a miniatura)
  Nav.noGrafico = function (chart, e) {
    try { const r = chart.getModel().getComponent('grid', 0).coordinateSystem.getRect(); return e.offsetY >= r.y && e.offsetY <= r.y + r.height; } catch (err) { return true; }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Nav;
  else raiz.Nav = Nav;
})(typeof window !== 'undefined' ? window : globalThis);
