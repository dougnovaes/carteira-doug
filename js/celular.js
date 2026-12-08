/* Carteira do Doug — versão para celular (somente leitura).
   Baixa data/carteira.enc (publicado pela extensão do computador) e data/cotacoes.enc (atualizado de hora em hora
   pelo GitHub Actions), decifra os dois aqui no aparelho e calcula tudo com o mesmo motor da extensão. */
(function () {
  'use strict';
  const E = window.Engine, C = window.Cripto;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl = (v) => (v == null || !isFinite(v) ? '-' : 'R$ ' + nf2.format(v));
  const brlK = (v) => (Math.abs(v) >= 1000 ? 'R$ ' + (v / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + 'k' : brl(v));
  const pct = (v) => (v == null || !isFinite(v) ? '-' : (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %');
  const qty = (v) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v).toLocaleString('pt-BR') : v.toLocaleString('pt-BR', { maximumFractionDigits: 4 }));
  const fd = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '-');
  const cls = (v) => (v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : '');
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  let S = null, P = null, COT = null, TX = [], POS = {}, SALES = [];
  const catOf = (c) => (S.assets[c] || {}).cat || 'acao';
  const nome = (c) => (S.assets[c] || {}).name || c;
  const rot = (c) => (/^[A-Z]{4}\d{1,2}$/.test(c) ? c : nome(c));
  const catColor = (k) => css('--c-' + k) || '#888';
  const preco = (c) => (S.quotes[c] && S.quotes[c].price) || null;

  // ---------- entrada e dados ----------
  async function baixar(arq) {
    const r = await fetch(`data/${arq}?t=${Date.now()}`, { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`não foi possível baixar ${arq} (HTTP ${r.status})`);
    return r.text();
  }
  function mergeDaily(code, arr) {
    if (!arr || !arr.length) return;
    S.historyD ||= {};
    const m = new Map((S.historyD[code] || []).map(([d, p]) => [d, p]));
    for (const [d, p] of arr) if (p > 0) m.set(d, p);
    const daily = [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    S.historyD[code] = daily;
    const mm = new Map((S.history[code] || []).map(([d, p]) => [d.slice(0, 7), [d, p]]));
    for (const [d, p] of daily) mm.set(d.slice(0, 7), [d, p]);
    S.history[code] = [...mm.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }
  async function abrir(senha) {
    const [tc, tq] = await Promise.all([baixar('carteira.enc'), baixar('cotacoes.enc')]);
    if (!tc) throw new Error('a carteira ainda não foi publicada pela extensão do computador');
    P = await C.decifrar(tc, senha);
    S = P.S; TX = P.txAll;
    COT = null;
    if (tq) { try { COT = await C.decifrar(tq, senha); } catch (e) { COT = null; } }
    if (COT) {
      for (const c in COT.quotes) { const q = COT.quotes[c], o = S.quotes[c]; if (!o || !o.date || (q.date && q.date >= o.date)) S.quotes[c] = q; }
      for (const c in COT.recent) mergeDaily(c, COT.recent[c]);
      for (const c in COT.dividends) { S.marketEvents ||= {}; const me = (S.marketEvents[c] ||= { splits: [], dividends: [] }); const m = new Map((me.dividends || []).map((d) => [d.date, d])); COT.dividends[c].forEach((d) => m.set(d.date, d)); me.dividends = [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1)); }
    }
    const r = E.positions(TX); POS = r.pos; SALES = r.sales;
  }

  // ---------- telas ----------
  const PAGES = { carteira: pageCarteira, proventos: pageProventos, patrimonio: pagePatrimonio, ir: pageIR };
  let charts = [];
  function chart(el, opt) {
    const c = echarts.init(el, null, { renderer: 'canvas' });
    c.setOption(Object.assign({ textStyle: { fontFamily: 'inherit', color: css('--muted') }, grid: { left: 48, right: 12, top: 16, bottom: 46 },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink') } } }, opt));
    charts.push(c); return c;
  }
  window.addEventListener('resize', () => charts.forEach((c) => c.resize()));
  function route() {
    charts.forEach((c) => c.dispose()); charts = [];
    const [pg, arg] = (location.hash.slice(1) || 'carteira').split('/');
    $$('.abas a').forEach((a) => a.classList.toggle('on', a.dataset.aba === pg));
    $('#voltar').hidden = pg !== 'ativo';
    const v = $('#view'); v.scrollTop = 0; window.scrollTo(0, 0);
    if (pg === 'ativo') pageAtivo(v, decodeURIComponent(arg || '')); else (PAGES[pg] || pageCarteira)(v);
  }
  const quando = () => {
    const pub = P.geradoEm ? new Date(P.geradoEm) : null, cot = COT && COT.geradoEm ? new Date(COT.geradoEm) : null;
    const f = (d) => d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `Carteira publicada em ${pub ? f(pub) : '-'} · cotações de ${cot ? f(cot) : 'quando a carteira foi publicada'}`;
  };
  // intervalo de gráficos: botões 6m/1a/2a/5a/tudo
  function intervalo(el, onChange, ini = 'tudo') {
    const ops = { 6: '6m', 12: '1a', 24: '2a', 60: '5a', tudo: 'Tudo' };
    el.innerHTML = Object.entries(ops).map(([k, n]) => `<button data-i="${k}" class="${k === ini ? 'on' : ''}">${n}</button>`).join('');
    el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); onChange(b.dataset.i); };
  }
  const desde = (k) => (k === 'tudo' ? null : E.addMonths(E.today().slice(0, 7), -+k) + E.today().slice(7));

  // caixa informado na extensão (Configurações), somado ao patrimônio como no computador
  const caixa = () => Object.values((S.settings && S.settings.caixa) || {}).reduce((a, v) => a + (+v || 0), 0);
  function totais() {
    let val = 0, custo = 0, dia = 0;
    // último pregão com cotação entre os ativos em carteira (fim de semana e feriado mostram o pregão anterior)
    const ult = Object.keys(POS).filter((c) => POS[c].q > 1e-9).map((c) => (S.quotes[c] || {}).date || '').sort().pop() || '';
    for (const c in POS) {
      const p = POS[c]; if (p.q <= 1e-9) continue;
      const px = preco(c) ?? p.pm, q = S.quotes[c] || {};
      val += p.q * px; custo += p.cost;
      if (q.variation != null && q.date === ult) dia += p.q * px * (q.variation / (100 + q.variation));
    }
    return { val, custo, dia, ult, caixa: caixa() };
  }

  // TIR da carteira: compras e subscrições saem; vendas (líquidas de taxas e IRRF), resgates, amortizações e
  // proventos creditados entram; DARFs pagos saem; o valor de hoje entra no fim. Mesmo cálculo da extensão.
  let tirCache = null;
  function tirCarteira(valorHoje) {
    if (tirCache && tirCache.v === valorHoje) return tirCache.r;
    const hoje = E.today(), fl = [];
    for (const t of TX) {
      if (t.type === 'C' || t.type === 'SUB') fl.push([t.date, -((t.v || 0) + (t.fees || 0))]);
      else if (t.type === 'V') fl.push([t.date, (t.v || 0) - (t.fees || 0) - (t.irrf || 0)]);
    }
    for (const x of S.proventos) if (x.status === 'pago' && x.pag && x.pag <= hoje && x.liq) fl.push([x.pag, x.liq]);
    for (const d of Object.values(S.settings.darfs || {})) if (d && d.data && d.valor > 0) fl.push([d.data, -d.valor]);
    const r = { total: E.xirr([...fl, [hoje, valorHoje]]), m12: null };
    try {
      const ser = E.monthlySeries({ ...S, transactions: TX.filter((t) => t.type !== 'AMORT') }, {});
      const a = new Date(hoje + 'T12:00:00Z'); a.setUTCMonth(a.getUTCMonth() - 12); const alvo = a.toISOString().slice(0, 10);
      const x = (ser.daily || []).filter((y) => y[0] <= alvo).pop();
      if (x && x[2] > 0) r.m12 = E.xirr([[x[0], -x[2]], ...fl.filter((f) => f[0] > x[0]), [hoje, valorHoje]]);
    } catch (e) { /* sem histórico suficiente */ }
    tirCache = { v: valorHoje, r };
    return r;
  }

  function pageCarteira(v) {
    $('#titulo').textContent = 'Carteira';
    const t = totais();
    const cats = {};
    for (const c in POS) { const p = POS[c]; if (p.q <= 1e-9) continue; const k = catOf(c); (cats[k] ||= []).push(c); }
    const valC = (c) => POS[c].q * (preco(c) ?? POS[c].pm);
    const ordem = E.CAT_ORDER.filter((k) => cats[k]).concat(Object.keys(cats).filter((k) => !E.CAT_ORDER.includes(k)));
    let ord = localStorage.getItem('cd-ord') || 'valor';
    const draw = () => {
      const key = { valor: (c) => -valC(c), dia: (c) => -((S.quotes[c] || {}).variation ?? -999), res: (c) => -(valC(c) / POS[c].cost - 1), nome: (c) => rot(c) };
      v.innerHTML = `
        <section class="resumo">
          <div class="big"><small>Patrimônio</small><b>${brl(t.val + t.caixa)}</b><span class="${cls(t.dia)}">${!t.ult || t.ult === E.today() ? 'hoje' : 'em ' + fd(t.ult)} ${t.dia >= 0 ? '▲' : '▼'} ${brl(t.dia)}</span>${t.caixa ? `<span>inclui caixa de ${brl(t.caixa)}</span>` : ''}</div>
          <div class="kv"><div><small>Valor aplicado</small><b>${brl(t.custo)}</b></div><div><small>Lucro não realizado</small><b class="${cls(t.val - t.custo)}">${brl(t.val - t.custo)}</b><span class="${cls(t.val - t.custo)}">${pct(t.val / t.custo - 1)}</span></div></div>
          ${(() => { const r = tirCarteira(t.val); return `<div class="kv"><div><small>TIR desde o início</small><b class="${cls(r.total)}">${pct(r.total)}</b><span>ao ano</span></div><div><small>TIR 12 meses</small><b class="${cls(r.m12)}">${pct(r.m12)}</b><span>ao ano</span></div></div>`; })()}
          <div class="barra">${ordem.map((k) => { const s = cats[k].reduce((a, c) => a + valC(c), 0); return `<i style="width:${(s / t.val) * 100}%;background:${catColor(k)}" title="${E.CATS[k] || k}"></i>`; }).join('')}</div>
        </section>
        <div class="ordenar">Ordenar por <select id="ord">${Object.entries({ valor: 'valor', dia: 'variação do dia', res: 'resultado', nome: 'nome' }).map(([k, n]) => `<option value="${k}" ${k === ord ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        ${ordem.map((k) => { const L = cats[k].slice().sort((a, b) => { const x = key[ord](a), y = key[ord](b); return typeof x === 'string' ? x.localeCompare(y) : x - y; }); const s = L.reduce((a, c) => a + valC(c), 0); const cu = L.reduce((a, c) => a + POS[c].cost, 0);
          return `<section class="cat"><h2 style="border-color:${catColor(k)}"><span>${E.CATS[k] || k}</span><b>${brl(s)}</b><small>${pct(s / t.val)} · <span class="${cls(s - cu)}">${pct(s / cu - 1)}</span></small></h2>
          ${L.map((c) => { const p = POS[c], q = S.quotes[c] || {}, px = preco(c); const r = valC(c) / p.cost - 1;
            return `<a class="linha" href="#ativo/${encodeURIComponent(c)}"><div class="l1"><b>${esc(rot(c))}</b><span>${brl(valC(c))}</span></div>
              <div class="l2"><span>${qty(p.q)} × ${px ? brl(px) : '-'} <em class="${cls(q.variation)}">${q.variation != null ? (q.variation >= 0 ? '+' : '') + q.variation.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' %' : ''}</em></span><span class="${cls(r)}">${pct(r)}</span></div></a>`; }).join('')}</section>`; }).join('')}
        <p class="nota">${quando()}</p>`;
      $('#ord').onchange = (e) => { ord = e.target.value; localStorage.setItem('cd-ord', ord); draw(); };
    };
    draw();
  }

  function pageAtivo(v, code) {
    $('#titulo').textContent = rot(code);
    const p = POS[code] || { q: 0, cost: 0, pm: 0 };
    const q = S.quotes[code] || {}, px = q.price || null, value = px ? p.q * px : 0;
    const tx = TX.filter((t) => t.code === code);
    const abate = !!S.settings.abaterAmortizacao;
    const provs = S.proventos.filter((x) => x.code === code && x.status === 'pago' && x.pag).sort((a, b) => (a.pag < b.pag ? -1 : 1));
    const provC = provs.filter((x) => !abate || x.type !== 'AMORT');
    // passo: posição e custo a cada data de operação ou provento
    const datas = [...new Set([...tx.map((t) => t.date), ...provC.map((x) => x.pag)])].sort();
    const passo = datas.map((d) => { const ps = E.positions(TX, { until: d }).pos[code]; return [d, ps ? ps.q : 0, ps ? ps.cost : 0, ps ? ps.pm : null]; });
    const pmH = [], pmL = []; let cred = 0, qAnt = 0, pi = 0;
    for (const [d, qq, cc, pm] of passo) {
      if (qq < qAnt - 1e-9) cred = qq > 1e-9 ? cred * qq / qAnt : 0;
      while (pi < provC.length && provC[pi].pag <= d) { if (qq > 1e-9) cred += provC[pi].liq; pi++; }
      qAnt = qq;
      pmH.push([d, qq > 1e-6 ? +pm.toFixed(4) : null]); pmL.push([d, qq > 1e-6 ? +((cc - cred) / qq).toFixed(4) : null]);
    }
    if (p.q > 1e-9) { pmH.push([E.today(), pmH[pmH.length - 1][1]]); pmL.push([E.today(), pmL[pmL.length - 1][1]]); }
    // TIR com os fluxos reais
    // preço da época: desfaz os desdobramentos e bonificações que o Yahoo embute e que as notas refletem (mesma regra do PC)
    const hist = E.desfazSplits(((S.historyD || {})[code] && S.historyD[code].length ? S.historyD[code] : S.history[code]) || [], E.splitsEfetivos(((S.marketEvents || {})[code] || {}).splits, TX.filter((t) => t.code === code))) || [];
    const fl = [];
    for (const t of tx) {
      if (t.type === 'C' || t.type === 'SUB') fl.push([t.date, -(t.v + (t.fees || 0))]);
      else if (t.type === 'V') fl.push([t.date, t.v - (t.fees || 0)]);
      else if (t.type === 'CONV_S' || t.type === 'CONV_E') { const ref = hist.filter((h) => h[0] <= t.date).pop(); fl.push([t.date, (t.type === 'CONV_S' ? 1 : -1) * (ref ? t.q * ref[1] : t.v)]); }
    }
    for (const x of provs) fl.push([x.pag, x.liq]);
    if (p.q > 1e-9) fl.push([E.today(), value]);
    const tir = E.xirr(fl), ganho = fl.reduce((a, x) => a + x[1], 0);
    const provTot = provs.reduce((a, x) => a + x.liq, 0);
    const aRec = S.proventos.filter((x) => x.code === code && x.status !== 'pago').sort((a, b) => ((a.pag || '9') < (b.pag || '9') ? -1 : 1));
    // se vender hoje
    let saida = '';
    if (p.q > 1e-9 && px) {
      const pmLq = (p.cost - cred) / p.q, gf = p.q * (px - p.pm), cat = catOf(code), venda = p.q * px;
      const aliq = cat === 'fii' ? 0.2 : ['etf', 'bdr', 'acao'].includes(cat) ? 0.15 : null;
      const isento = cat === 'acao' && venda <= 20000;
      const ir = gf > 0 && aliq && !isento ? gf * aliq : 0;
      const s = p.q * (px - pmLq) - ir;
      saida = `<div class="aviso ${s >= 0 ? 'ok' : 'warn'}"><b>Se vender tudo hoje:</b> <b class="${cls(s)}">${brl(s)}</b>, contando os proventos desta posição${ir ? ` e descontado IR estimado de ${brl(ir)}` : isento && gf > 0 ? ' (isento: venda de ações até R$ 20 mil no mês)' : ''}. Equilíbrio em <b>${brl(pmLq)}</b> por cota (preço médio ${brl(p.pm)}).</div>`;
    }
    v.innerHTML = `
      <section class="resumo">
        <div class="big"><small>${esc(nome(code))}</small><b>${brl(value)}</b><span class="${cls(q.variation)}">${px ? brl(px) : '-'} ${q.variation != null ? `(${q.variation >= 0 ? '+' : ''}${q.variation.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} %)` : ''} · ${fd(q.date)}</span></div>
        <div class="kv"><div><small>Quantidade</small><b>${qty(p.q)}</b></div><div><small>Preço médio</small><b>${brl(p.pm)}</b></div>
          <div><small>Resultado</small><b class="${cls(value - p.cost)}">${p.q > 1e-9 ? brl(value - p.cost) : '-'}</b></div><div><small>Proventos recebidos</small><b>${brl(provTot)}</b></div>
          <div><small>TIR do ativo</small><b class="${cls(tir)}">${tir == null ? '-' : pct(tir) + ' a.a.'}</b></div><div><small>Resultado total</small><b class="${cls(ganho)}">${brl(ganho)}</b></div></div>
      </section>
      ${saida}
      <section class="card"><h3>Preço × preço médio</h3><div class="int" id="int-a"></div><div id="ch-a" class="ch"></div>
        <p class="nota">Linha laranja: preço médio líquido de proventos (custo − proventos ÷ quantidade). Preço acima dela: lucro contando os proventos.</p></section>
      <section class="card"><h3>Operações</h3>${tx.filter((t) => ['C', 'V', 'SUB', 'BON'].includes(t.type)).slice().reverse().slice(0, 30).map((t) => `<div class="mini"><span>${fd(t.date)}</span><span>${E.TYPES[t.type] || t.type}</span><span>${qty(t.q)}</span><span>${brl(t.v)}</span></div>`).join('') || '<p class="nota">Nenhuma.</p>'}</section>
      <section class="card"><h3>Proventos</h3>${aRec.map((x) => `<div class="mini"><span>${x.pag ? fd(x.pag) : 'sem data'}</span><span>${E.PTYPES[x.type] || x.type}</span><span class="tag">a receber</span><span>${brl(x.liq)}</span></div>`).join('')}${provs.slice().reverse().slice(0, 24).map((x) => `<div class="mini"><span>${fd(x.pag)}</span><span>${E.PTYPES[x.type] || x.type}</span><span>${x.reembolso ? 'reembolso' : ''}</span><span>${brl(x.liq)}</span></div>`).join('') || (aRec.length ? '' : '<p class="nota">Nenhum.</p>')}</section>`;
    const pri = tx.length ? E.addMonths(tx.map((t) => t.date).sort()[0].slice(0, 7), -1) + '-01' : null;
    const c = chart($('#ch-a'), {});
    const desenha = (k) => {
      const d0 = desde(k) || pri; const f = (a) => a.filter((x) => !d0 || x[0] >= d0);
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, xAxis: { type: 'time' }, yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: css('--line') } } },
        tooltip: { valueFormatter: (x) => brl(x) },
        series: [{ name: 'Preço', type: 'line', showSymbol: false, data: f(hist), itemStyle: { color: css('--accent') } },
          { name: 'Preço médio', type: 'line', step: 'end', symbol: 'emptyCircle', symbolSize: 4, data: f(pmH), itemStyle: { color: '#a78bfa' } },
          { name: 'Médio líq. de proventos', type: 'line', step: 'end', symbol: 'emptyCircle', symbolSize: 3.5, data: f(pmL), itemStyle: { color: '#f5b342' } },
          { name: 'Compras', type: 'scatter', symbolSize: 7, data: f(tx.filter((t) => t.type === 'C' && t.p > 0).map((t) => [t.date, t.p])), itemStyle: { color: css('--up') } },
          { name: 'Vendas', type: 'scatter', symbolSize: 7, data: f(tx.filter((t) => t.type === 'V' && t.p > 0).map((t) => [t.date, t.p])), itemStyle: { color: css('--down') } }] }, true);
    };
    intervalo($('#int-a'), desenha); desenha('tudo');
  }

  function pageProventos(v) {
    $('#titulo').textContent = 'Proventos';
    const hoje = E.today();
    // mesmas regras do computador (E.proventosStats): 12 meses contados desde o 1º dia do mês; a receber = provisionados
    const st = E.proventosStats(S), pagos = S.proventos.filter((p) => p.status === 'pago');
    const tot12 = st.m12;
    const futuros = S.proventos.filter((p) => p.status !== 'pago').sort((a, b) => ((a.pag || '9') < (b.pag || '9') ? -1 : 1));
    const totF = st.provisionado;
    const recentes = pagos.filter((p) => p.pag <= hoje).sort((a, b) => (a.pag < b.pag ? 1 : -1)).slice(0, 40);
    const linha = (p) => `<a class="linha" href="#ativo/${encodeURIComponent(p.code)}"><div class="l1"><b>${esc(rot(p.code))}</b><span>${brl(p.liq)}</span></div><div class="l2"><span>${E.PTYPES[p.type] || p.type} · ${p.reembolso || !p.q ? 'reembolso (ações alugadas)' : qty(p.q) + ' cotas'}</span><span>${p.pag ? fd(p.pag) : 'sem data'}</span></div></a>`;
    v.innerHTML = `<section class="resumo"><div class="kv"><div><small>Últimos 12 meses</small><b>${brl(tot12)}</b><span>${brl(tot12 / 12)} por mês</span></div><div><small>A receber</small><b>${brl(totF)}</b><span>${futuros.length} provento(s)</span></div></div></section>
      <section class="card"><h3>Por mês</h3><div class="int" id="int-p"></div><div id="ch-p" class="ch"></div></section>
      <section class="card"><h3>A receber</h3>${futuros.map(linha).join('') || '<p class="nota">Nenhum provento anunciado.</p>'}</section>
      <section class="card"><h3>Recebidos recentemente</h3>${recentes.map(linha).join('')}</section>`;
    const c = chart($('#ch-p'), {});
    const desenha = (k) => {
      const n = k === 'tudo' ? 1000 : +k, de = E.addMonths(hoje.slice(0, 7), -n + 1);
      const meses = []; for (let m = S.proventos.reduce((a, p) => (p.pag && p.pag < a ? p.pag : a), hoje).slice(0, 7); m <= E.addMonths(hoje.slice(0, 7), 3); m = E.addMonths(m, 1)) if (m >= de) meses.push(m);
      const cats = [...new Set(S.proventos.map((p) => catOf(p.code)))];
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, xAxis: { type: 'category', data: meses.map((m) => m.slice(5) + '/' + m.slice(2, 4)) }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => (x >= 1000 ? x / 1000 + 'k' : x) } },
        tooltip: { valueFormatter: (x) => brl(x) },
        series: [...cats.map((k) => ({ name: E.CATS[k] || k, type: 'bar', stack: 'p', itemStyle: { color: catColor(k) }, data: meses.map((m) => +S.proventos.filter((p) => p.status === 'pago' && catOf(p.code) === k && (p.pag || '').startsWith(m)).reduce((a, p) => a + p.liq, 0).toFixed(2)) })),
          { name: 'A receber', type: 'bar', stack: 'p', itemStyle: { color: css('--line') }, data: meses.map((m) => +S.proventos.filter((p) => p.status !== 'pago' && (p.pag || '').startsWith(m)).reduce((a, p) => a + (p.liq || 0), 0).toFixed(2)) }] }, true);
    };
    intervalo($('#int-p'), desenha, '12'); desenha('12');
  }

  function pagePatrimonio(v) {
    $('#titulo').textContent = 'Patrimônio';
    const data = E.monthlySeries({ ...S, transactions: TX.filter((t) => t.type !== 'AMORT') }, {});
    const t = totais();
    v.innerHTML = `<section class="resumo"><div class="big"><small>Patrimônio</small><b>${brl(t.val + t.caixa)}</b><span class="${cls(t.val - t.custo)}">${brl(t.val - t.custo)} sobre o aplicado</span>${t.caixa ? `<span>inclui caixa de ${brl(t.caixa)}</span>` : ''}</div></section>
      <section class="card"><h3>Patrimônio × valor aplicado</h3><div class="int" id="int-t"></div><div id="ch-t" class="ch"></div></section>
      <p class="nota">${quando()}</p>`;
    const c = chart($('#ch-t'), {});
    const desenha = (k) => {
      const d0 = desde(k); const D = data.filter((m) => !d0 || m.ym >= d0.slice(0, 7));
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, xAxis: { type: 'category', data: D.map((m) => m.ym.slice(5) + '/' + m.ym.slice(2, 4)) }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => (x >= 1000 ? x / 1000 + 'k' : x) } },
        tooltip: { valueFormatter: (x) => brl(x) },
        series: [{ name: 'Patrimônio', type: 'line', symbol: 'emptyCircle', symbolSize: 4, areaStyle: { opacity: 0.12 }, data: D.map((m) => Math.round(m.value)), itemStyle: { color: css('--accent') } },
          { name: 'Valor aplicado', type: 'line', symbol: 'emptyCircle', symbolSize: 4, data: D.map((m) => Math.round(Object.values(m.invCat || {}).reduce((a, x) => a + x, 0))), itemStyle: { color: '#a78bfa' } }] }, true);
    };
    intervalo($('#int-t'), desenha, '24'); desenha('24');
  }

  function pageIR(v) {
    $('#titulo').textContent = 'Imposto de renda';
    const ir = E.irMensal({ ...S, transactions: TX });
    const pagos = S.settings.darfs || {};
    const darfs = ir.filter((m) => m.darf > 0);
    const pend = darfs.filter((m) => !pagos[m.ym]);
    const L = ir.filter((m) => m.ym <= E.today().slice(0, 7)).pop() || {};
    v.innerHTML = `<section class="resumo"><div class="kv"><div><small>DARFs pendentes</small><b class="${pend.length ? 'down' : ''}">${pend.length}</b><span>${brl(pend.reduce((a, m) => a + m.darf, 0))} de principal</span></div>
        <div><small>Prejuízo a compensar</small><b>${brl(L.lossComum || 0)}</b><span>comum · day trade ${brl(L.lossDt || 0)} · FII ${brl(L.lossFii || 0)}</span></div></div></section>
      <section class="card"><h3>DARFs (código 6015)</h3>${darfs.slice().reverse().map((m) => { const pg = pagos[m.ym]; const venc = E.darfVencimento(m.ym);
        return `<div class="mini"><span>${m.ym.slice(5)}/${m.ym.slice(0, 4)}</span><span>${brl(m.darf)}</span><span class="${pg ? 'up' : E.today() > venc ? 'down' : ''}">${pg ? 'pago em ' + fd(pg.data) : (E.today() > venc ? 'vencido em ' : 'vence em ') + fd(venc)}</span></div>`; }).join('') || '<p class="nota">Nenhum DARF a pagar.</p>'}
        <p class="nota">Emissão e registro de pagamento ficam na extensão do computador.</p></section>`;
  }

  // ---------- início ----------
  async function entrar(senha, lembrar) {
    $('#msg').textContent = 'Abrindo…';
    try {
      await abrir(senha);
      if (lembrar) localStorage.setItem('cd-senha', senha); else localStorage.removeItem('cd-senha');
      sessionStorage.setItem('cd-senha', senha);
      $('#entrar').hidden = true; $('#app').hidden = false; $('#msg').textContent = '';
      route();
    } catch (e) {
      $('#msg').textContent = /senha/.test(e.message) ? 'Senha incorreta.' : 'Não foi possível abrir: ' + e.message;
      localStorage.removeItem('cd-senha');
    }
  }
  $('#f-senha').onsubmit = (e) => { e.preventDefault(); entrar($('#senha').value, $('#lembrar').checked); };
  $('#sair').onclick = () => { localStorage.removeItem('cd-senha'); sessionStorage.removeItem('cd-senha'); location.hash = ''; location.reload(); };
  $('#recarregar').onclick = () => entrar(sessionStorage.getItem('cd-senha') || localStorage.getItem('cd-senha'), !!localStorage.getItem('cd-senha'));
  $('#voltar').onclick = () => history.back();
  window.addEventListener('hashchange', () => S && route());
  const guardada = sessionStorage.getItem('cd-senha') || localStorage.getItem('cd-senha');
  if (guardada) { $('#lembrar').checked = !!localStorage.getItem('cd-senha'); entrar(guardada, !!localStorage.getItem('cd-senha')); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
