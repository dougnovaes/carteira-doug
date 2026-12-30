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
  // Baixa direto do repositório (API do GitHub, sem o cache do site, que podia entregar a carteira de dias atrás);
  // se a API falhar (limite de consultas, rede), usa o arquivo do site. Fica o mais novo dos dois.
  const REPO = 'dougnovaes/carteira-doug';
  async function baixar(arq) {
    const pega = async (url, op) => { try { const r = await fetch(url, op); if (r.status === 404) return { nao: true }; if (!r.ok) return { erro: r.status }; return { txt: await r.text() }; } catch (e) { return { erro: e.message }; } };
    const [a, b] = await Promise.all([
      pega(`https://api.github.com/repos/${REPO}/contents/data/${arq}?t=${Date.now()}`, { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw' } }),
      pega(`data/${arq}?t=${Date.now()}`, { cache: 'no-store' }),
    ]);
    if (a.nao && b.nao) return null;
    const txts = [...new Set([a.txt, b.txt].filter(Boolean))]; // iguais: decifra uma vez só
    if (!txts.length) throw new Error(`não foi possível baixar ${arq} (${a.erro || ''} ${b.erro || ''})`);
    return txts;
  }
  // entre as cópias baixadas, a de geração mais recente
  async function maisNova(txts, senha) {
    if (!txts) return null;
    let melhor = null;
    let erro = null;
    for (const t of txts) { let o; try { o = await C.decifrar(t, senha); } catch (e) { erro = e; continue; } if (!melhor || (o.geradoEm || '') > (melhor.geradoEm || '')) melhor = o; }
    if (!melhor && erro) throw erro;
    return melhor;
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
    P = await maisNova(tc, senha);
    S = P.S; TX = P.txAll;
    COT = null;
    if (tq) { try { COT = await maisNova(tq, senha); } catch (e) { COT = null; } }
    if (COT) {
      // fica a cotação mais nova; no mesmo pregão, a da origem atualizada por último (mesma regra do computador)
      E.juntaCotacoes(S.quotes, (S.meta || {}).quotesAt, COT.quotes, COT.geradoEm);
      for (const c in COT.recent) mergeDaily(c, COT.recent[c]);
      // proventos anunciados na B3 (Empresas Listadas), cruzados com as posições, como na extensão
      if (Array.isArray(COT.anuncios) && COT.anuncios.length) {
        try { const r = E.aplicaAnuncios(S, TX, COT.anuncios); const ids = new Set(S.proventos.map((p) => p.id)); r.novos.forEach((p) => { if (!ids.has(p.id)) S.proventos.push(p); }); r.ajustes.forEach((x) => (x.p.dataCom = x.dataCom)); } catch (e) { /* segue sem os anúncios */ }
      }
      for (const c in COT.dividends) { S.marketEvents ||= {}; const me = (S.marketEvents[c] ||= { splits: [], dividends: [] }); const m = new Map((me.dividends || []).map((d) => [d.date, d])); COT.dividends[c].forEach((d) => m.set(d.date, d)); me.dividends = [...m.values()].sort((a, b) => (a.date < b.date ? -1 : 1)); }
    }
    // a B3 usa 31/12/9999 para data ainda não definida: fica sem data (senão os gráficos criariam meses até o ano 9999)
    for (const x of S.proventos) { if ((x.pag || '') >= '9000') x.pag = ''; if ((x.dataCom || '') >= '9000') x.dataCom = ''; }
    // pagamento que já chegou: pago "a confirmar", como na extensão (a B3 confirma depois)
    E.presumePagos(S.proventos);
    // um provento, um lançamento: junta as cópias (anúncio da B3 e lançamento do computador), como na extensão
    try { E.consolidaProventos(S.proventos); } catch (e) { /* segue com a lista como veio */ }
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
    c.setOption = (o, ...r) => {
      if (o && Array.isArray(o.series)) o.series.forEach((sr) => { if (sr && sr.id == null && sr.name != null) sr.id = sr.name; });
      // gráficos com data-nav: barra de períodos (js/navegador.js), com miniatura e alças; se falhar, o gráfico sai sem ela
      if (el.dataset.nav && o && Array.isArray(o.series) && o.xAxis) {
        try { const cfg = navCfg(el, o); const x = orig(Nav.opcao(o, cfg), ...r); Nav.ligar(c, el, cfg); return x; }
        catch (e) { console.error('Barra de períodos:', e); }
      }
      return orig(o, ...r);
    };
    if (el.id) vivos[k] = { c, el };
    c.setOption(Object.assign({ textStyle: { fontFamily: 'inherit', color: css('--muted') }, grid: { left: 48, right: 12, top: 16, bottom: 46 },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink') } } }, opt));
    charts.push(c); return c;
  }
  window.addEventListener('resize', () => charts.forEach((c) => c.resize()));
  // configuração da barra de períodos: o trecho fica guardado por tela e gráfico (o mesmo para todos os ativos, como no
  // computador); em eixo de categorias, a data de cada posição vem em el._navCfg.datas
  function navCfg(el, o) {
    const xa = [].concat(o.xAxis)[0] || {};
    return { chave: tela.split('/')[0] + '|' + el.id, tipo: xa.type === 'category' ? 'categoria' : 'tempo', compacto: true,
      botoes: ['1m', '3m', '6m', 'ano', '1a', '2a', '5a', 'tudo'], ...(el._navCfg || {}) };
  }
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
    // carteira publicada há mais de um dia: transações e proventos recentes não estão aqui (o patrimônio diverge do computador)
    const velha = pub && (Date.now() - pub.getTime()) > 36 * 3600 * 1000;
    return `${velha ? '<b style="color:var(--down)">Dados do computador desatualizados — abra a extensão no computador para publicar de novo. </b>' : ''}Carteira publicada em ${pub ? f(pub) : '-'} · cotações de ${cot ? f(cot) : 'quando a carteira foi publicada'}`;
  };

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
      const pubD = P.geradoEm ? new Date(P.geradoEm) : null, velha = pubD && (Date.now() - pubD.getTime()) > 36 * 3600 * 1000;
      v.innerHTML = `${velha ? `<section class="card" style="border-color:var(--down)"><b style="color:var(--down)">Dados do computador de ${pubD.toLocaleDateString('pt-BR')}</b><p class="nota">Transações e proventos posteriores não estão aqui, por isso o patrimônio difere do computador. Abra a extensão no computador para publicar de novo.</p></section>` : ''}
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
    const q = S.quotes[code] || {}, px = q.price || null, value = p.q * (px ?? p.pm); // sem cotação, pelo preço médio (como no computador)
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
    // histórico completo: o mensal (desde o início da negociação) antes do diário, como no computador
    const hD = (S.historyD || {})[code] || [], hM = (S.history || {})[code] || [];
    const hist = E.desfazSplits((hD.length ? [...hM.filter((x) => x[0] < hD[0][0]), ...hD] : hM), E.splitsEfetivos(((S.marketEvents || {})[code] || {}).splits, TX.filter((t) => t.code === code))) || [];
    const { tir, ganho } = E.tirAtivo(code, TX, S.proventos, p.q > 1e-9 ? value : 0, hist); // a mesma conta do computador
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
      <section class="card"><h3>Preço × preço médio</h3><div id="ch-a" class="ch" data-nav="1"></div>
        <p class="nota">Linha laranja: preço médio líquido de proventos (custo − proventos ÷ quantidade). Preço acima dela: lucro contando os proventos.</p></section>
      <section class="card"><h3>Operações</h3>${tx.filter((t) => ['C', 'V', 'SUB', 'BON'].includes(t.type)).slice().reverse().slice(0, 30).map((t) => `<div class="mini"><span>${fd(t.date)}</span><span>${E.TYPES[t.type] || t.type}</span><span>${qty(t.q)}</span><span>${brl(t.v)}</span></div>`).join('') || '<p class="nota">Nenhuma.</p>'}</section>
      <section class="card"><h3>Proventos</h3>${aRec.map((x) => `<div class="mini"><span>${x.pag ? fd(x.pag) : 'sem data'}</span><span>${E.PTYPES[x.type] || x.type}</span><span class="tag">a receber</span><span>${brl(x.liq)}</span></div>`).join('')}${provs.slice().reverse().slice(0, 24).map((x) => `<div class="mini"><span>${fd(x.pag)}</span><span>${E.PTYPES[x.type] || x.type}</span><span>${x.reembolso ? 'reembolso' : ''}</span><span>${brl(x.liq)}</span></div>`).join('') || (aRec.length ? '' : '<p class="nota">Nenhum.</p>')}</section>`;
    const pri = tx.length ? tx.map((t) => t.date).sort()[0] : null;
    // o histórico mensal antigo do Yahoo às vezes começa com o mesmo preço repetido por anos (ex.: ITSA4, 2000 a 2005):
    // é preenchimento, não negociação; essa sequência inicial (6 ou mais meses iguais) sai do gráfico, como no computador
    { let n = 1; while (n < hist.length && hist[n][1] === hist[0][1]) n++; if (n >= 6 && n < hist.length) hist.splice(0, n); }
    // sem histórico baixado (ativo recém-comprado): a linha de preço vem dos preços das operações e da cotação atual,
    // como no computador, para o gráfico e a barra de períodos terem com o que trabalhar
    if (!hist.length) {
      for (const t of TX.filter((t) => t.code === code && ['C', 'V', 'SUB'].includes(t.type) && t.p > 0).sort((a, b) => (a.date < b.date ? -1 : 1))) if (!hist.length || hist[hist.length - 1][0] !== t.date) hist.push([t.date, t.p]);
      const q = (S.quotes || {})[code]; if (q && q.price > 0) { const d = (q.date || E.today()).slice(0, 10); if (!hist.length || hist[hist.length - 1][0] < d) hist.push([d, q.price]); }
    }
    const c = chart($('#ch-a'), {});
    const desenha = () => {
      const f = (a) => a;
      // barra de períodos: abre em "1ª op."; a miniatura mostra só o preço; os degraus do preço médio ficam visíveis no início do trecho
      c.getDom()._navCfg = { op: pri, padrao: pri ? 'op' : 'tudo', mini: ['Preço'], altLegenda: 52, aoMudar: (de) => Nav.bordaDegraus(c, de) };
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, grid: { left: 48, right: 12, top: 16, bottom: 46 }, xAxis: { type: 'time' }, yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: css('--line') } } },
        tooltip: { valueFormatter: (x) => brl(x) },
        series: [{ name: 'Preço', type: 'line', showSymbol: false, data: f(hist), itemStyle: { color: css('--accent') } },
          { name: 'Preço médio', type: 'line', step: 'end', symbol: 'emptyCircle', symbolSize: 4, data: f(pmH), itemStyle: { color: '#a78bfa' } },
          { name: 'Médio líq. de proventos', type: 'line', step: 'end', symbol: 'emptyCircle', symbolSize: 3.5, data: f(pmL), itemStyle: { color: '#f5b342' } },
          { name: 'Compras', type: 'scatter', symbolSize: 7, data: f(tx.filter((t) => t.type === 'C' && t.p > 0).map((t) => [t.date, t.p])), itemStyle: { color: css('--up') } },
          { name: 'Vendas', type: 'scatter', symbolSize: 7, data: f(tx.filter((t) => t.type === 'V' && t.p > 0).map((t) => [t.date, t.p])), itemStyle: { color: css('--down') } }] }, TROCA);
    };
    desenha();
  }

  // botões de escolha (como os de intervalo), com uma opção marcada
  function seg(el, ops, ini, onChange) {
    el.innerHTML = ops.map(([k, n]) => `<button data-k="${k}" class="${k === ini ? 'on' : ''}">${n}</button>`).join('');
    el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); onChange(b.dataset.k); };
  }
  const nomeMes = (ym) => { if (!ym) return 'Sem data de pagamento'; const t = new Date(ym + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };

  function pageProventos(v) {
    $('#titulo').textContent = 'Proventos';
    const hoje = E.today(), ano = hoje.slice(0, 4), anoAnt = String(+ano - 1);
    // mesmas regras do computador (E.proventosStats): 12 meses contados desde o 1º dia do mês; a receber = provisionados
    const st = E.proventosStats(S), pagos = S.proventos.filter((p) => p.status === 'pago' && p.pag && p.pag <= hoje);
    const vp = pref('cd-ver-provisionados'), ve = pref('cd-ver-encerradas');
    const soma = (a) => a.reduce((t, p) => t + (p.liq || 0), 0);
    const tot12 = st.m12;
    // este ano × o mesmo período do ano passado
    const ytd = soma(pagos.filter((p) => p.pag.startsWith(ano))), ytdAnt = soma(pagos.filter((p) => p.pag.startsWith(anoAnt) && p.pag.slice(5) <= hoje.slice(5)));
    const t = totais();
    const futuros = S.proventos.filter((p) => p.status !== 'pago').sort((a, b) => ((a.pag || '9') < (b.pag || '9') ? -1 : 1));
    const linha = (p) => `<a class="linha" href="#ativo/${encodeURIComponent(p.code)}"><div class="l1"><b>${esc(rot(p.code))}</b><span>${brl(p.liq)}</span></div><div class="l2"><span>${E.PTYPES[p.type] || p.type} · ${p.reembolso || !p.q ? 'reembolso (ações alugadas)' : qty(p.q) + ' cotas'}</span><span>${p.pag ? fd(p.pag) : 'sem data'}${p.presumido ? ' · a confirmar' : ''}</span></div></a>`;
    const agrupa = (lista) => { const g = {}; for (const p of lista) (g[(p.pag || '').slice(0, 7)] ||= []).push(p); return g; };
    const gF = agrupa(futuros);
    const porMesF = Object.keys(gF).sort((a, b) => ((a || '9') < (b || '9') ? -1 : 1)).map((ym) => `<div class="grupo"><span>${nomeMes(ym)}</span><b>${brl(soma(gF[ym]))}</b></div>${gF[ym].map(linha).join('')}`).join('');
    v.innerHTML = `<section class="resumo">
        <div class="kv"><div><small>Últimos 12 meses</small><b>${brl(tot12)}</b><span>${brl(tot12 / 12)} por mês</span></div>
          <div><small>Em ${ano}</small><b>${brl(ytd)}</b><span>${ytdAnt ? `<em class="${cls(ytd - ytdAnt)}">${ytd >= ytdAnt ? '▲' : '▼'} ${pct(ytd / ytdAnt - 1)}</em> sobre ${anoAnt} até ${fd(hoje).slice(0, 5)}` : 'sem base no ano anterior'}</span></div>
          <div><small>Rendimento 12 meses</small><b>${pct(t.val ? tot12 / t.val : null)}</b><span>sobre o valor de hoje</span></div>
          <div><small>Sobre o custo</small><b>${pct(t.custo ? tot12 / t.custo : null)}</b><span>yield on cost, 12 meses</span></div>
          ${vp ? `<div><small>A receber</small><b>${brl(st.provisionado)}</b><span>${futuros.length} provento(s) anunciado(s)</span></div>` : ''}
          <div><small>Total recebido</small><b>${brl(st.total)}</b><span>desde o início</span></div></div>
        <div class="caixas">${caixaHtml('cd-ver-provisionados', 'Ver provisionados')}${caixaHtml('cd-ver-encerradas', 'Ver encerradas')}</div></section>
      <section class="card"><h3>Evolução</h3><div class="int" id="vis-p"></div><div id="ch-p" class="ch" data-nav="1"></div></section>
      ${vp ? `<section class="card"><h3>A receber, por mês</h3>${porMesF || '<p class="nota">Nenhum provento anunciado.</p>'}</section>` : ''}
      <section class="card"><h3>Por ativo</h3><div class="int" id="per-a"></div><div class="int chips" id="cat-a"></div><div id="lista-a"></div></section>
      <section class="card"><h3>Recebidos</h3><div class="busca"><input id="busca-p" type="search" placeholder="Buscar ativo (ex.: MXRF11)" autocomplete="off"></div><div id="lista-p"></div></section>
      <p class="nota">${quando()}</p>`;
    ligaCaixas(v, () => pageProventos(v));

    // ---- gráfico: por mês (com intervalo) ou por ano, empilhado por categoria
    const c = chart($('#ch-p'), {});
    const cats = [...new Set(S.proventos.map((p) => catOf(p.code)))];
    let vis = 'mes', reinicia = false;
    const desenha = () => {
      let rot = [], chaves = [], pre = (p) => (p.pag || '');
      if (vis === 'ano') {
        const a0 = (pagos.map((p) => p.pag).sort()[0] || hoje).slice(0, 4);
        for (let y = +a0; y <= +ano + (vp ? 1 : 0); y++) { chaves.push(String(y)); rot.push(String(y)); }
      } else {
        // toda a história; o trecho visível vem da barra de períodos (padrão: 1 ano)
        for (let m = (pagos.map((p) => p.pag).sort()[0] || hoje).slice(0, 7); m <= E.addMonths(hoje.slice(0, 7), vp ? 3 : 0); m = E.addMonths(m, 1)) { chaves.push(m); rot.push(m.slice(5) + '/' + m.slice(2, 4)); }
      }
      c.getDom()._navCfg = { datas: chaves.map((k) => (vis === 'ano' ? k + '-01-01' : k + '-01')), padrao: vis === 'ano' ? 'tudo' : '1a', reiniciar: reinicia };
      const tot = (lista, k) => +soma(lista.filter((p) => pre(p).startsWith(k))).toFixed(2);
      c.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, grid: { left: 44, right: 10, top: 16, bottom: 52 },
        xAxis: { type: 'category', data: rot }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => (x >= 1000 ? x / 1000 + 'k' : x) } },
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => `${ps[0].axisValue}<br>${ps.filter((x) => x.value).map((x) => `${x.marker}${x.seriesName}: ${brl(x.value)}`).join('<br>')}<br><b>Total: ${brl(ps.reduce((a, x) => a + (x.value || 0), 0))}</b>` },
        series: [...cats.map((k) => ({ name: E.CATS[k] || k, type: 'bar', stack: 'p', itemStyle: { color: catColor(k) }, data: chaves.map((m) => tot(pagos.filter((p) => catOf(p.code) === k), m)) })),
          ...(vp ? [{ name: 'A receber', type: 'bar', stack: 'p', itemStyle: { color: css('--line') }, data: chaves.map((m) => tot(futuros, m)) }] : [])] }, TROCA);
    };
    // por mês e por ano têm eixos diferentes: ao trocar, o trecho volta ao padrão de cada um
    seg($('#vis-p'), [['mes', 'Por mês'], ['ano', 'Por ano']], vis, (k) => { vis = k; reinicia = true; desenha(); reinicia = false; });
    desenha();

    // ---- por ativo: total no período, último provento, rendimento sobre o preço de hoje e sobre o custo (12 meses)
    let per = '12', catF = 'todas';
    // mesma janela móvel do cartão "Últimos 12 meses" (E.proventosStats): de hoje menos m meses, exclusive, até hoje
    const ini = (m) => E.mesesAtras(hoje, m);
    const listaA = () => {
      const de = per === 'tudo' ? '0000' : ini(+per), i12 = ini(12);
      const at = {};
      for (const p of pagos) {
        const a = (at[p.code] ||= { code: p.code, tot: 0, t12: 0, ult: null });
        if (per === 'tudo' || p.pag > de) a.tot += p.liq || 0;
        if (p.pag > i12) a.t12 += p.liq || 0;
        if (!a.ult || p.pag > a.ult.pag) a.ult = p;
      }
      if (vp) for (const p of futuros) { const a = (at[p.code] ||= { code: p.code, tot: 0, t12: 0, ult: null }); a.prov = (a.prov || 0) + (p.liq || 0); }
      let rows = Object.values(at).map((a) => { const ps = POS[a.code], q = ps ? ps.q : 0, px = preco(a.code) ?? (ps && ps.pm); return { ...a, q, aberta: q > 1e-9, dy: q && px ? a.t12 / (q * px) : null, yoc: q && ps.cost ? a.t12 / ps.cost : null }; });
      rows = rows.filter((r) => (ve || r.aberta) && (catF === 'todas' || catOf(r.code) === catF) && (r.tot > 0 || r.prov));
      rows.sort((a, b) => b.tot - a.tot || (b.prov || 0) - (a.prov || 0));
      const totC = rows.reduce((s, r) => s + r.tot, 0);
      $('#lista-a').innerHTML = rows.length ? `<div class="grupo"><span>${rows.length} ${rows.length === 1 ? 'ativo' : 'ativos'}</span><b>${brl(totC)}</b></div>` + rows.map((r) => `<a class="linha${r.aberta ? '' : ' enc'}" href="#ativo/${encodeURIComponent(r.code)}">
          <div class="l1"><b>${esc(rot(r.code))}</b><span>${brl(r.tot)}</span></div>
          <div class="barra"><i style="width:${totC ? Math.max(1, (r.tot / rows[0].tot) * 100) : 0}%;background:${catColor(catOf(r.code))}"></i></div>
          <div class="l2"><span>${r.aberta ? `rend. ${pct(r.dy)} · custo ${pct(r.yoc)}` : 'encerrada'}${r.prov ? ` · a receber ${brl(r.prov)}` : ''}</span><span>${r.ult ? `último ${brl(r.ult.liq)} em ${fd(r.ult.pag)}` : ''}</span></div></a>`).join('') : '<p class="nota">Nenhum provento no período.</p>';
    };
    seg($('#per-a'), [['12', '12 meses'], ['24', '24 meses'], ['tudo', 'Tudo']], per, (k) => { per = k; listaA(); });
    seg($('#cat-a'), [['todas', 'Todas'], ...cats.filter((k) => pagos.some((p) => catOf(p.code) === k)).map((k) => [k, E.CATS[k] || k])], catF, (k) => { catF = k; listaA(); });
    listaA();

    // ---- recebidos: agrupados por mês, com busca e "mostrar mais"
    let nMeses = 3;
    const listaP = () => {
      const q = ($('#busca-p').value || '').trim().toUpperCase();
      const lista = pagos.filter((p) => !q || p.code.includes(q) || String((S.assets[p.code] || {}).name || '').toUpperCase().includes(q)).sort((a, b) => (a.pag < b.pag ? 1 : -1));
      const g = agrupa(lista), ms = Object.keys(g).sort().reverse(), vis = q ? ms : ms.slice(0, nMeses);
      $('#lista-p').innerHTML = (vis.map((ym) => `<div class="grupo"><span>${nomeMes(ym)}</span><b>${brl(soma(g[ym]))}</b></div>${g[ym].map(linha).join('')}`).join('') || '<p class="nota">Nada encontrado.</p>')
        + (!q && ms.length > nMeses ? `<button class="mais" id="mais-p">Mostrar mais meses (${ms.length - nMeses} restantes)</button>` : '')
        + (q && lista.length ? `<div class="grupo"><span>Total de ${esc(q)}</span><b>${brl(soma(lista))}</b></div>` : '');
      const b = $('#mais-p'); if (b) b.onclick = () => { nMeses += 6; listaP(); };
    };
    $('#busca-p').oninput = listaP;
    listaP();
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
        <section class="card"><h3>Carteira × CDI</h3><div id="ch-r" class="ch" data-nav="1"></div>${cdi ? '' : '<p class="nota">Carregue os índices na extensão do computador para comparar com o CDI.</p>'}</section>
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
      const desenha = () => {
        // toda a história, em % desde o início; a barra de períodos recomeça as duas linhas em 0 % no início do trecho
        const D = daily; if (!D.length) return;
        const c0 = D[0][1], f0 = cdi ? (D.map(([d]) => cdi(d)).find((x) => x) || null) : null, P = D;
        const sCart = P.map(([d, c]) => [d, +((c / c0 - 1) * 100).toFixed(2)]);
        const sCdi = f0 ? P.map(([d]) => { const f = cdi(d); return [d, f ? +((f / f0 - 1) * 100).toFixed(2) : null]; }) : null;
        ch.getDom()._navCfg = { rebase: ['Carteira', 'CDI'], escala: 100, padrao: '1a' };
        Nav.originais(ch, sCdi ? { Carteira: sCart, CDI: sCdi } : { Carteira: sCart });
        ch.setOption({ legend: { bottom: 0, textStyle: { color: css('--muted') } }, grid: { left: 48, right: 12, top: 16, bottom: 46 }, xAxis: { type: 'time' }, yAxis: { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: (x) => x + '%' } },
          tooltip: { valueFormatter: (x) => (x == null ? '-' : x.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' %') },
          series: [{ name: 'Carteira', type: 'line', showSymbol: false, data: sCart, itemStyle: { color: '#f5b342' }, areaStyle: { opacity: 0.1 } },
            ...(sCdi ? [{ name: 'CDI', type: 'line', showSymbol: false, data: sCdi, itemStyle: { color: '#00b4d8' } }] : [])] }, TROCA);
      };
      desenha();
    };
    draw();
  }

  function pagePatrimonio(v) {
    $('#titulo').textContent = 'Patrimônio';
    const data = serie(), hoje = E.today();
    const t = totais(), apl = (m) => Object.values(m.invCat || {}).reduce((a, x) => a + x, 0);
    // crescimento do patrimônio em 6, 12 e 24 meses (inclui aportes e resgates, como no computador)
    const cresc = (n) => { const i = data.length - 1 - n; return i < 0 || !data[i].value ? null : (t.val) / data[i].value - 1; };
    // composição de hoje
    const vh = valoresHoje(), porCat = {}; for (const c in vh) porCat[catOf(c)] = (porCat[catOf(c)] || 0) + vh[c];
    const topo = Object.entries(vh).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const meses = data.map((m) => m.ym).reverse();
    v.innerHTML = `<section class="resumo"><div class="big"><small>Patrimônio</small><b>${brl(t.val + t.caixa)}</b><span class="${cls(t.val - t.custo)}">${brl(t.val - t.custo)} (${pct(t.custo ? t.val / t.custo - 1 : null)}) sobre o aplicado</span>${t.caixa ? `<span>inclui caixa de ${brl(t.caixa)}</span>` : ''}</div>
        <div class="kv k3">${[6, 12, 24].map((n) => `<div><small>${n} meses</small><b class="${cls(cresc(n))}">${pct(cresc(n))}</b><span>crescimento</span></div>`).join('')}</div>
        <div class="kv"><div><small>Valor aplicado</small><b>${brl(t.custo)}</b><span>custo das posições</span></div><div><small>Ganho realizado</small><b class="${cls(SALES.reduce((a, x) => a + (x.gain || 0), 0))}">${brl(SALES.reduce((a, x) => a + (x.gain || 0), 0))}</b><span>em vendas, desde o início</span></div></div></section>
      <section class="card"><h3>Evolução</h3><div class="int" id="vis-t"></div><div id="ch-t" class="ch" data-nav="1"></div><p class="nota" id="nota-t"></p></section>
      <section class="card"><h3>Composição</h3><div id="ch-c" class="ch ch-s"></div>
        ${topo.map(([c, x]) => `<a class="linha" href="#ativo/${encodeURIComponent(c)}"><div class="l1"><b>${esc(rot(c))}</b><span>${brl(x)}</span></div><div class="barra"><i style="width:${Math.max(1, (x / topo[0][1]) * 100)}%;background:${catColor(catOf(c))}"></i></div><div class="l2"><span>${E.CATS[catOf(c)] || catOf(c)}</span><span>${pct(t.val ? x / t.val : null)} da carteira</span></div></a>`).join('')}
        ${Object.keys(vh).length > 10 ? `<p class="nota">As 10 maiores posições de ${Object.keys(vh).length}.</p>` : ''}</section>
      <section class="card"><h3>Resumo do mês <select id="mes-r" class="sel">${meses.map((m) => `<option value="${m}">${nomeMes(m)}</option>`).join('')}</select></h3><div id="res-m"></div></section>
      <p class="nota">${quando()}</p>`;

    // ---- evolução: total × aplicado, por categoria, ou variação mensal (aportes × mercado)
    const c = chart($('#ch-t'), {});
    let vis = 'total';
    const fmtK = (x) => (Math.abs(x) >= 1000 ? Math.round(x / 1000) + 'k' : x);
    const desenha = () => {
      // toda a história; o trecho visível vem da barra de períodos (padrão: 2 anos) e vale para as três visualizações
      const D = data;
      c.getDom()._navCfg = { datas: D.map((m) => m.ym + '-01'), padrao: '2a' };
      const X = { type: 'category', data: D.map((m) => m.ym.slice(5) + '/' + m.ym.slice(2, 4)) }, Y = { type: 'value', splitLine: { lineStyle: { color: css('--line') } }, axisLabel: { formatter: fmtK } };
      const base = { legend: { bottom: 0, textStyle: { color: css('--muted') } }, grid: { left: 44, right: 10, top: 16, bottom: 52 }, xAxis: X, yAxis: Y };
      let nota = '';
      if (vis === 'total') {
        c.setOption({ ...base, tooltip: { trigger: 'axis', valueFormatter: (x) => brl(x) },
          series: [{ name: 'Patrimônio', type: 'line', symbol: 'emptyCircle', symbolSize: 4, areaStyle: { opacity: 0.12 }, data: D.map((m) => Math.round(m.value)), itemStyle: { color: css('--accent') } },
            { name: 'Valor aplicado', type: 'line', symbol: 'emptyCircle', symbolSize: 4, data: D.map((m) => Math.round(apl(m))), itemStyle: { color: '#a78bfa' } }] }, TROCA);
      } else if (vis === 'cat') {
        const cats = [...new Set(D.flatMap((m) => Object.keys(m.byCat || {})))].filter((k) => D.some((m) => (m.byCat || {})[k] > 0));
        c.setOption({ ...base, tooltip: { trigger: 'axis', formatter: (ps) => `${ps[0].axisValue}<br>${ps.filter((x) => x.value).map((x) => `${x.marker}${x.seriesName}: ${brl(x.value)}`).join('<br>')}<br><b>Total: ${brl(ps.reduce((a, x) => a + (x.value || 0), 0))}</b>` },
          series: cats.map((k) => ({ name: E.CATS[k] || k, type: 'line', stack: 'c', symbol: 'none', areaStyle: { opacity: 0.85 }, lineStyle: { width: 0 }, itemStyle: { color: catColor(k) }, data: D.map((m) => Math.round((m.byCat || {})[k] || 0)) })) }, TROCA);
      } else {
        // variação do patrimônio no mês = aportes líquidos (variação do valor aplicado) + efeito do mercado (o resto)
        const idx = data.indexOf(D[0]);
        const ap = D.map((m, i) => { const p = data[idx + i - 1]; return p ? Math.round(apl(m) - apl(p)) : 0; });
        const mk = D.map((m, i) => { const p = data[idx + i - 1]; return p ? Math.round(m.value - p.value - (apl(m) - apl(p))) : 0; });
        nota = 'Aportes líquidos: compras menos vendas pelo custo. Mercado: o restante da variação (preços, proventos reinvestidos não entram).';
        c.setOption({ ...base, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => `${ps[0].axisValue}<br>${ps.map((x) => `${x.marker}${x.seriesName}: ${brl(x.value)}`).join('<br>')}<br><b>Variação: ${brl(ps.reduce((a, x) => a + (x.value || 0), 0))}</b>` },
          series: [{ name: 'Aportes líquidos', type: 'bar', stack: 'v', itemStyle: { color: '#a78bfa' }, data: ap },
            { name: 'Mercado', type: 'bar', stack: 'v', itemStyle: { color: css('--up') }, data: mk.map((x) => ({ value: x, itemStyle: { color: x >= 0 ? css('--up') : css('--down') } })) }] }, TROCA);
      }
      $('#nota-t').textContent = nota; $('#nota-t').style.display = nota ? '' : 'none';
    };
    seg($('#vis-t'), [['total', 'Total × aplicado'], ['cat', 'Por categoria'], ['var', 'Variação']], vis, (k) => { vis = k; desenha(); });
    desenha();

    // ---- composição por categoria (rosca)
    const cc = chart($('#ch-c'), {});
    const ent = Object.entries(porCat).filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]);
    cc.setOption({ tooltip: { trigger: 'item', formatter: (p) => `${p.marker}${p.name}: ${brl(p.value)} (${p.percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} %)` },
      legend: { orient: 'vertical', right: 6, top: 'middle', textStyle: { color: css('--ink') }, formatter: (n) => { const e = ent.find(([k]) => (E.CATS[k] || k) === n); return `${n}  ${pct(e && t.val ? e[1] / t.val : null)}`; } },
      series: [{ name: 'Composição', type: 'pie', radius: ['48%', '74%'], center: ['30%', '50%'], label: { show: false }, itemStyle: { borderColor: css('--bg'), borderWidth: 2 },
        data: ent.map(([k, x]) => ({ name: E.CATS[k] || k, value: Math.round(x), itemStyle: { color: catColor(k) } })) }] }, TROCA);

    // ---- resumo do mês: proventos, compras, vendas, ganho realizado, posições iniciadas e encerradas
    const resumoMes = () => {
      const ym = $('#mes-r').value, fim = ym + '-31', ant = E.addMonths(ym, -1) + '-31';
      const tm = TX.filter((x) => (x.date || '').startsWith(ym));
      const compras = tm.filter((x) => x.type === 'C' || x.type === 'SUB').reduce((a, x) => a + (x.v || 0) + (x.fees || 0), 0);
      const vendas = tm.filter((x) => x.type === 'V').reduce((a, x) => a + (x.v || 0) - (x.fees || 0), 0);
      const ganho = SALES.filter((x) => (x.date || '').startsWith(ym)).reduce((a, x) => a + (x.gain || 0), 0);
      const prov = S.proventos.filter((p) => p.status === 'pago' && (p.pag || '').startsWith(ym)).reduce((a, p) => a + (p.liq || 0), 0);
      const p0 = E.positions(TX, { until: ant }).pos, p1 = E.positions(TX, { until: fim }).pos;
      const tem = (P, c) => P[c] && P[c].q > 1e-9;
      const abriu = Object.keys(p1).filter((c) => tem(p1, c) && !tem(p0, c)), fechou = Object.keys(p0).filter((c) => tem(p0, c) && !tem(p1, c));
      const m = data.find((x) => x.ym === ym), mAnt = data.find((x) => x.ym === E.addMonths(ym, -1));
      $('#res-m').innerHTML = `<div class="kv pad">
          <div><small>Patrimônio no fim do mês</small><b>${brl(m && m.value)}</b><span>${m && mAnt && mAnt.value ? `<em class="${cls(m.value - mAnt.value)}">${brl(m.value - mAnt.value)}</em> no mês` : ''}</span></div>
          <div><small>Proventos</small><b>${brl(prov)}</b><span>recebidos no mês</span></div>
          <div><small>Compras</small><b>${brl(compras)}</b><span>${tm.filter((x) => x.type === 'C' || x.type === 'SUB').length} operação(ões)</span></div>
          <div><small>Vendas</small><b>${brl(vendas)}</b><span>ganho realizado <em class="${cls(ganho)}">${brl(ganho)}</em></span></div></div>
        <div class="tirsub"><span>Posições iniciadas: ${abriu.length ? abriu.map((c) => esc(rot(c))).join(', ') : 'nenhuma'}</span><span>Encerradas: ${fechou.length ? fechou.map((c) => esc(rot(c))).join(', ') : 'nenhuma'}</span></div>`;
    };
    $('#mes-r').onchange = resumoMes; resumoMes();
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
