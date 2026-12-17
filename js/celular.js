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
      // proventos anunciados na B3 (Empresas Listadas), cruzados com as posições, como na extensão
      if (Array.isArray(COT.anuncios) && COT.anuncios.length) {
        try { const r = E.aplicaAnuncios(S, TX, COT.anuncios); const ids = new Set(S.proventos.map((p) => p.id)); r.novos.forEach((p) => { if (!ids.has(p.id)) S.proventos.push(p); }); r.ajustes.forEach((x) => (x.p.dataCom = x.dataCom)); } catch (e) { /* segue sem os anúncios */ }
      }
      for (const c in COT.dividends) { S.marketEvents ||= {}; const me = (S.marketEvents[c] ||= { splits: [], dividends: [] }); const m = new Map((me.dividends || []).map((d) => [d.date, d])); COT.dividends[c].forEach((d) => m.set(d.date, d)); me.dividends = [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1)); }
    }
    // pagamento que já chegou: pago "a confirmar", como na extensão (a B3 confirma depois)
    E.presumePagos(S.proventos);
    const r = E.positions(TX); POS = r.pos; SALES = r.sales; serieCache = null; resumoCache = null; tirCache = null;
  }

  // ---------- telas ----------
  const PAGES = { carteira: pageCarteira, proventos: pageProventos, rentabilidade: pageRentabilidade, patrimonio: pagePatrimonio, ir: pageIR };
  // Gráficos reaproveitados enquanto a tela é a mesma: ao marcar uma caixa ou trocar o intervalo, o gráfico de
  // mesmo id volta ao lugar e só recebe os dados novos; as séries entram e saem e a escala se ajusta com animação.
  // TROCA substitui as séries (as de mesmo nome são atualizadas) e mantém o resto, como a legenda desligada.
  const TROCA = { replaceMerge: ['series', 'tooltip', 'dataZoom', 'visualMap', 'graphic'] };
  let charts = [], vivos = {}, tela = '';
  function chart(el, opt) {
    const k = tela + '|' + el.id, vivo = el.id && vivos[k];
    if (vivo && !vivo.c.isDisposed()) {
      if (vivo.el !== el) el.replaceWith(vivo.el);
      // só redimensiona se o tamanho mudou: redimensionar redesenha sem animação e cortaria a transição
      if (vivo.c.getWidth() !== vivo.el.clientWidth || vivo.c.getHeight() !== vivo.el.clientHeight) vivo.c.resize();
      return vivo.c;
    }
    const c = echarts.init(el, null, { renderer: 'canvas' });
    // cada série ganha id = nome: ao trocar as séries, a de mesmo id é reconhecida e só muda de valor (sem renascer)
    const orig = c.setOption.bind(c);
    c.setOption = (o, ...r) => { if (o && Array.isArray(o.series)) o.series.forEach((sr) => { if (sr && sr.id == null && sr.name != null) sr.id = sr.name; }); return orig(o, ...r); };
    if (el.id) vivos[k] = { c, el };
    c.setOption(Object.assign({ textStyle: { fontFamily: 'inherit', color: css('--muted') }, grid: { left: 48, right: 12, top: 16, bottom: 46 },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink') } } }, opt));
    charts.push(c); return c;
  }
  window.addEventListener('resize', () => charts.forEach((c) => c.resize()));
  function route() {
    const [pg, arg] = (location.hash.slice(1) || 'carteira').split('/');
    // outra tela: descarta os gráficos; a mesma tela redesenhada: eles ficam (ver chart())
    if (tela !== pg + '/' + (arg || '')) { charts.forEach((c) => c.dispose()); charts = []; vivos = {}; tela = pg + '/' + (arg || ''); }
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

  // Caixas "Ver encerradas" e "Ver provisionados": desmarcadas por padrão, guardadas no aparelho (mesmas chaves do PC)
  const pref = (k) => localStorage.getItem(k) === '1';
  const caixaHtml = (k, txt) => `<label class="chk"><input type="checkbox" data-pref="${k}" ${pref(k) ? 'checked' : ''}> ${txt}</label>`;
  const ligaCaixas = (el, redesenha) => $$('input[data-pref]', el).forEach((i) => (i.onchange = () => { localStorage.setItem(i.dataset.pref, i.checked ? '1' : '0'); resumoCache = null; redesenha(); }));
  let serieCache = null;
  const serie = () => (serieCache ||= E.monthlySeries({ ...S, transactions: TX.filter((t) => t.type !== 'AMORT') }, {}));
  const valoresHoje = () => { const o = {}; for (const c in POS) { const p = POS[c]; if (p.q > 1e-9) o[c] = p.q * (preco(c) ?? p.pm); } return o; };
  const cdiF = () => E.fatorCDI((S.bench && S.bench.daily && S.bench.daily.CDI) || []);
  // TIR da carteira, por categoria e por ativo: E.tirResumo, a mesma conta do computador
  let resumoCache = null;
  function tirResumo() {
    const enc = pref('cd-ver-encerradas');
    if (resumoCache && resumoCache.enc === enc) return resumoCache.r;
    let r; try { r = E.tirResumo(S, TX, { valorHoje: valoresHoje(), series: serie(), cdi: cdiF(), encerradas: enc }); } catch (e) { r = { tot: {}, cats: {}, encerradas: enc }; }
    resumoCache = { enc, r };
    return r;
  }

  let tirCache = null;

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
          ${(() => { const R = tirResumo(), a = R.tot[0] && R.tot[0].tir, b = R.tot[12] && R.tot[12].tir, nt = R.encerradas ? 'ao ano' : 'ao ano · sem encerradas'; return `<a class="kv" href="#rentabilidade"><div><small>TIR desde o início</small><b class="${cls(a)}">${pct(a)}</b><span>${nt}</span></div><div><small>TIR 12 meses</small><b class="${cls(b)}">${pct(b)}</b><span>${nt}</span></div></a>`; })()}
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
    const aRec = S.proventos.filter((x) => x.code === code && x.status !== 'pago' && pref('cd-ver-provisionados')).sort((a, b) => ((a.pag || '9') < (b.pag || '9') ? -1 : 1));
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
          { name: 'Vendas', type: 'scatter', symbolSize: 7, data: f(tx.filter((t) => t.type === 'V' && t.p > 0).map((t) => [t.date, t.p])), itemStyle: { color: css('--down') } }] }, TROCA);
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
    const vp = pref('cd-ver-provisionados');
    const linha = (p) => `<a class="linha" href="#ativo/${encodeURIComponent(p.code)}"><div class="l1"><b>${esc(rot(p.code))}</b><span>${brl(p.liq)}</span></div><div class="l2"><span>${E.PTYPES[p.type] || p.type} · ${p.reembolso || !p.q ? 'reembolso (ações alugadas)' : qty(p.q) + ' cotas'}</span><span>${p.pag ? fd(p.pag) : 'sem data'}${p.presumido ? ' · a confirmar' : ''}</span></div></a>`;
    // a receber agrupado por mês de pagamento, com o subtotal de cada mês
    const nomeMes = (ym) => { if (!ym) return 'Sem data de pagamento'; const t = new Date(ym + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
    const grupos = {}; for (const p of futuros) (grupos[(p.pag || '').slice(0, 7)] ||= []).push(p);
    const porMes = Object.keys(grupos).sort((a, b) => (a || '9') < (b || '9') ? -1 : 1).map((ym) => `<div class="grupo"><span>${nomeMes(ym)}</span><b>${brl(grupos[ym].reduce((a, p) => a + (p.liq || 0), 0))}</b></div>${grupos[ym].map(linha).join('')}`).join('');
    v.innerHTML = `<section class="resumo"><div class="kv"><div><small>Últimos 12 meses</small><b>${brl(tot12)}</b><span>${brl(tot12 / 12)} por mês</span></div>${vp ? `<div><small>A receber</small><b>${brl(totF)}</b><span>${futuros.length} provento(s)</span></div>` : `<div><small>Total recebido</small><b>${brl(st.total)}</b><span>desde o início</span></div>`}</div>
        <div class="caixas">${caixaHtml('cd-ver-provisionados', 'Ver provisionados')}</div></section>
      <section class="card"><h3>Por mês</h3><div class="int" id="int-p"></div><div id="ch-p" class="ch"></div></section>
      ${vp ? `<section class="card"><h3>A receber, por mês</h3>${porMes || '<p class="nota">Nenhum provento anunciado.</p>'}</section>` : ''}
      <section class="card"><h3>Recebidos recentemente</h3>${recentes.map(linha).join('')}</section>`;
    ligaCaixas(v, () => pageProventos(v));
    const c = chart($('#ch-p'), {});
    const desenha = (k) => {
      const n = k === 'tudo' ? 1000 : +k, de = E.addMonths(hoje.slice(0, 7), -n + 1);
      const meses = []; for (let m = S.proventos.reduce((a, p) => (p.pag && p.pag < a ? p.pag : a), hoje).slice(0, 7); m <= E.addMonths(hoje.slice(0, 7), vp ? 3 : 0); m = E.addMonths(m, 1)) if (m >= de) meses.push(m);
      const cats = [...new Set(S.proventos.map((p) => catOf(p.code)))];
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, xAxis: { type: 'category', data: meses.map((m) => m.slice(5) + '/' + m.slice(2, 4)) }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => (x >= 1000 ? x / 1000 + 'k' : x) } },
        tooltip: { valueFormatter: (x) => brl(x) },
        series: [...cats.map((k) => ({ name: E.CATS[k] || k, type: 'bar', stack: 'p', itemStyle: { color: catColor(k) }, data: meses.map((m) => +S.proventos.filter((p) => p.status === 'pago' && catOf(p.code) === k && (p.pag || '').startsWith(m)).reduce((a, p) => a + p.liq, 0).toFixed(2)) })),
          ...(vp ? [{ name: 'A receber', type: 'bar', stack: 'p', itemStyle: { color: css('--line') }, data: meses.map((m) => +S.proventos.filter((p) => p.status !== 'pago' && (p.pag || '').startsWith(m)).reduce((a, p) => a + (p.liq || 0), 0).toFixed(2)) }] : [])] }, TROCA);
    };
    intervalo($('#int-p'), desenha, '12'); desenha('12');
  }

  function pageRentabilidade(v) {
    $('#titulo').textContent = 'Rentabilidade';
    const ser = serie(), cdi = cdiF(), hoje = E.today();
    if (!ser.length) { v.innerHTML = '<p class="nota">Sem transações.</p>'; return; }
    const acc = ser[ser.length - 1].acc;
    const accAt = (m) => { const i = ser.length - 1 - m; return i < 0 ? null : (1 + acc) / (1 + ser[i].acc) - 1; };
    const cdiAt = (m) => { if (!cdi) return null; const i = ser.length - 1 - m; const d0 = i < 0 ? null : ser[i].date; const a = d0 && cdi(d0), b = cdi(hoje); return a && b ? b / a - 1 : null; };
    const cdi0 = (() => { if (!cdi) return null; const a = cdi(ser[0].date), b = cdi(hoje); return a && b ? b / a - 1 : null; })();
    const draw = () => {
      const R = tirResumo(), T = R.tot;
      const tirB = (t) => (t && t.tir != null ? `<b class="${cls(t.tir)}">${pct(t.tir)}</b>` : '<b>-</b>');
      const cdiS = (t) => (t && t.tirCDI != null ? `CDI: ${pct(t.tirCDI)}` : 'ao ano');
      const cats = Object.entries(R.cats).sort((a, b) => b[1].valor - a[1].valor);
      const abertos = JSON.parse(sessionStorage.getItem('cd-rt-abertas') || '{}');
      v.innerHTML = `
        <section class="resumo">
          <div class="big"><small>Rentabilidade acumulada</small><b class="${cls(acc)}">${pct(acc)}</b><span>desde ${ser[0].ym.slice(5)}/${ser[0].ym.slice(0, 4)} · sistema de cotas${cdi0 != null ? ` · CDI ${pct(cdi0)}` : ''}</span></div>
          <div class="kv k3">${[6, 12, 24].map((m) => `<div><small>${m} meses</small><b class="${cls(accAt(m))}">${pct(accAt(m))}</b><span>${cdiAt(m) != null ? 'CDI ' + pct(cdiAt(m)) : ''}</span></div>`).join('')}</div>
        </section>
        <section class="card"><h3>Carteira × CDI</h3><div class="int" id="int-r"></div><div id="ch-r" class="ch"></div>${cdi ? '' : '<p class="nota">Carregue os índices na extensão do computador para comparar com o CDI.</p>'}</section>
        <section class="card"><h3>TIR <span class="h3-dir">${caixaHtml('cd-ver-encerradas', 'Ver encerradas')}</span></h3>
          <div class="kv k3 pad">${[[0, 'Desde o início'], [12, '12 meses'], [24, '24 meses']].map(([m, l]) => `<div><small>${l}</small>${tirB(T[m])}<span>${cdiS(T[m])}</span></div>`).join('')}</div>
          ${cats.map(([c, x]) => {
            const at = Object.entries(x.ativos || {}).sort((a, b) => (b[1].aberta - a[1].aberta) || (b[1].valor - a[1].valor));
            const nAb = at.filter(([, y]) => y.aberta).length, nEnc = at.length - nAb;
            return `<details class="tircat" data-c="${c}" ${abertos[c] ? 'open' : ''}><summary style="border-color:${catColor(c)}"><span class="nm"><b>${E.CATS[c] || c}</b><small>${nAb} ${nAb === 1 ? 'ativo' : 'ativos'}${nEnc ? ` · ${nEnc} ${nEnc === 1 ? 'encerrado' : 'encerrados'}` : ''}</small></span>
              <span class="tv">${tirB(x.t0)}<small>12m ${x.t12 && x.t12.tir != null ? `<em class="${cls(x.t12.tir)}">${pct(x.t12.tir)}</em>` : '-'}</small></span></summary>
              <div class="tirsub"><span>Valor hoje ${brl(x.valor)}</span><span>Resultado <b class="${cls(x.t0 && x.t0.resultado)}">${brl(x.t0 && x.t0.resultado)}</b></span><span>CDI no mesmo fluxo ${x.t0 && x.t0.tirCDI != null ? pct(x.t0.tirCDI) : '-'}</span></div>
              ${at.map(([code, y]) => `<a class="linha${y.aberta ? '' : ' enc'}" href="#ativo/${encodeURIComponent(code)}"><div class="l1"><b>${esc(rot(code))}</b><span>${y.t0 && y.t0.tir != null ? `<b class="${cls(y.t0.tir)}">${pct(y.t0.tir)}</b>` : '-'}</span></div>
                <div class="l2"><span>${y.aberta ? brl(y.valor) : 'encerrada'} · resultado <em class="${cls(y.t0 && y.t0.resultado)}">${brl(y.t0 && y.t0.resultado)}</em></span><span>12m ${y.t12 && y.t12.tir != null ? `<em class="${cls(y.t12.tir)}">${pct(y.t12.tir)}</em>` : '-'}</span></div></a>`).join('')}
            </details>`; }).join('')}
          <p class="nota">TIR: quanto o dinheiro rendeu ao ano, com as datas e os valores reais de compras, vendas e proventos, mais o valor de hoje. ${R.encerradas ? 'Inclui as posições encerradas e os DARFs pagos.' : 'Só os ativos em carteira hoje; marque “Ver encerradas” para a TIR completa (com os DARFs).'}</p></section>
        <p class="nota">${quando()}</p>`;
      ligaCaixas(v, draw);
      $$('details.tircat', v).forEach((d) => d.addEventListener('toggle', () => { const o = JSON.parse(sessionStorage.getItem('cd-rt-abertas') || '{}'); o[d.dataset.c] = d.open; sessionStorage.setItem('cd-rt-abertas', JSON.stringify(o)); }));
      // gráfico: cota diária da carteira × CDI acumulado, ambos em % desde o início do intervalo
      const daily = ser.daily && ser.daily.length ? ser.daily : ser.map((m) => [m.date, 1 + m.acc]);
      const ch = chart($('#ch-r'), {});
      const desenha = (k) => {
        const d0 = desde(k); const D = daily.filter(([d]) => !d0 || d >= d0); if (!D.length) return;
        const c0 = D[0][1], f0 = cdi && cdi(D[0][0]);
        const step = Math.max(1, Math.floor(D.length / 400)), P = D.filter((x, i) => i % step === 0 || i === D.length - 1);
        ch.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, xAxis: { type: 'time' }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => x + '%' } },
          tooltip: { valueFormatter: (x) => (x == null ? '-' : x.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' %') },
          series: [{ name: 'Carteira', type: 'line', showSymbol: false, data: P.map(([d, c]) => [d, +((c / c0 - 1) * 100).toFixed(2)]), itemStyle: { color: '#f5b342' }, areaStyle: { opacity: 0.1 } },
            ...(f0 ? [{ name: 'CDI', type: 'line', showSymbol: false, data: P.map(([d]) => { const f = cdi(d); return [d, f ? +((f / f0 - 1) * 100).toFixed(2) : null]; }), itemStyle: { color: '#00b4d8' } }] : [])] }, TROCA);
      };
      intervalo($('#int-r'), desenha, '12'); desenha('12');
    };
    draw();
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
          { name: 'Valor aplicado', type: 'line', symbol: 'emptyCircle', symbolSize: 4, data: D.map((m) => Math.round(Object.values(m.invCat || {}).reduce((a, x) => a + x, 0))), itemStyle: { color: '#a78bfa' } }] }, TROCA);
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
