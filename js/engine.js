// Motor de cálculo da carteira: posições, preço médio, resultados, séries mensais, proventos e IR.
(function (root) {
  'use strict';
  const E = {};

  E.CATS = {
    acao: 'Ações', fii: 'FIIs', etf: 'ETF', bdr: 'BDRs', tesouro: 'Tesouro', fundo: 'Fundos Invest.',
    rendafixa: 'Renda fixa', cripto: 'Criptomoedas', stock: 'Stocks', reit: 'REITs',
  };
  E.CAT_ORDER = ['acao', 'fii', 'tesouro', 'etf', 'bdr', 'fundo', 'rendafixa', 'stock', 'reit', 'cripto'];
  E.TYPES = {
    C: 'Compra', V: 'Venda', BON: 'Bonificação', DESD: 'Desdobramento', GRUP: 'Grupamento',
    CONV_S: 'Conversão (S)', CONV_E: 'Conversão (E)', SUB: 'Subscrição', AMORT: 'Amortização', TRANSF: 'Transferência de custódia',
  };
  E.PTYPES = { DIV: 'Dividendo', JCP: 'JCP', REND: 'Rendimento', AMORT: 'Amortização', REND_TRIB: 'Rend. Tributado', ALUGUEL: 'Aluguel (BTC)' };
  // ETFs de renda fixa: IR retido na fonte, fora do DARF mensal
  E.ETF_RF = new Set(['LFTS11', 'IMAB11', 'IRFM11', 'FIXA11', 'B5P211', 'IB5M11', 'LFTB11', 'NTNS11', 'B5MB11', 'IMBB11', 'SPXB11', 'DEBB11']);

  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  E.r2 = r2;
  const TYPE_ORDER = { CONV_S: 0, DESD: 1, GRUP: 1, C: 2, SUB: 2, BON: 3, CONV_E: 4, AMORT: 5, V: 6, TRANSF: 7 };

  E.sortTx = (txs) => txs.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9)));

  E.monthKey = (d) => d.slice(0, 7);
  E.addMonths = (ym, n) => {
    let [y, m] = ym.split('-').map(Number);
    m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; }
    return `${y}-${String(m).padStart(2, '0')}`;
  };
  E.monthEnd = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(y, m, 0));
    return d.toISOString().slice(0, 10);
  };
  E.today = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  E.isoAdd = (iso, days) => new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);

  // Processa as transações e devolve posições e vendas realizadas.
  // opts: { until: 'AAAA-MM-DD', broker: 'XP' | null, assets }
  E.positions = function (txs, opts = {}) {
    const pos = {};
    const sales = [];
    const convPend = {}; // custo que saiu numa conversão (CONV_S), à espera da entrada (CONV_E) da mesma data
    const get = (code) => (pos[code] ||= { code, q: 0, cost: 0, realized: 0, first: null, last: null, brokers: {}, bought: 0, sold: 0, bonus: 0 });
    for (const t of E.sortTx(txs)) {
      if (opts.until && t.date > opts.until) break;
      if (opts.broker && t.broker !== opts.broker && t.to !== opts.broker) continue;
      if (opts.broker && t.type === 'TRANSF') {
        // visão por corretora: transferência funciona como saída/entrada ao custo médio
        const p0 = get(t.code);
        if (t.broker === opts.broker) { const pm = p0.q > 1e-9 ? p0.cost / p0.q : 0; p0.q -= t.q; p0.cost -= pm * t.q; p0.brokers[t.broker] = (p0.brokers[t.broker] || 0) - t.q; t._pm = pm; }
        else { const pm = t._pm != null ? t._pm : (t.pm || 0); p0.q += t.q; p0.cost += pm * t.q; p0.brokers[t.to] = (p0.brokers[t.to] || 0) + t.q; }
        if (Math.abs(p0.q) < 1e-6) { p0.q = 0; p0.cost = 0; }
        continue;
      }
      const p = get(t.code);
      p.first ||= t.date; p.last = t.date;
      const q = Number(t.q) || 0;
      const v = Number(t.v) || 0;
      const fees = Number(t.fees) || 0;
      const b = (p.brokers[t.broker] ||= 0);
      switch (t.type) {
        case 'C': case 'SUB': {
          // recompra de venda a descoberto: o ganho é apurado na data da recompra (regra da Receita)
          let qq = q, vv = v + fees;
          if (p.q < -1e-9) {
            const qc = Math.min(qq, -p.q), pv = p.cost / p.q; // preço médio de venda do descoberto (p.cost < 0)
            const cust = vv * (qc / qq), rec = pv * qc;
            sales.push({ id: t.id, date: t.date, code: t.code, broker: t.broker, q: qc, v: rec, fees: 0, irrf: 0, cost: cust, gain: rec - cust, pm: cust / qc, short: true });
            p.realized += rec - cust; p.q += qc; p.cost += rec; p.brokers[t.broker] = b + qc;
            qq -= qc; vv -= cust; if (qq < 1e-9) break;
          }
          p.q += qq; p.cost += vv; p.bought += vv; p.brokers[t.broker] = (p.brokers[t.broker] || 0) + qq; break;
        }
        case 'BON':
          p.q += q; p.cost += v; p.bonus += v; p.brokers[t.broker] = b + q; break;
        case 'DESD': case 'GRUP': {
          // q = fator (ex.: 2 para desdobramento 1:2, 0.1 para grupamento 10:1)
          const f = q || 1; p.q *= f;
          for (const k in p.brokers) p.brokers[k] *= f;
          break;
        }
        case 'CONV_S': {
          const share = p.q > 0 ? Math.min(1, q / p.q) : 1;
          const costOut = p.cost * share;
          p.q -= q; p.cost -= costOut; p.brokers[t.broker] = b - q;
          t._convCost = costOut; (convPend[t.date] ||= []).push(costOut); break;
        }
        case 'CONV_E': {
          // incorporação/conversão: o custo de aquisição passa inteiro para o ativo recebido (critério da Receita);
          // o valor informado no lançamento só é usado quando não há a saída correspondente na mesma data
          const pend = convPend[t.date];
          const c = pend && pend.length ? pend.shift() : v;
          p.q += q; p.cost += c; p.brokers[t.broker] = b + q; break;
        }
        case 'AMORT':
          p.cost = Math.max(0, p.cost - v); break;
        case 'TRANSF':
          // muda apenas a custódia (corretora); quantidade total e custo não se alteram
          p.brokers[t.broker] = b - q; p.brokers[t.to] = (p.brokers[t.to] || 0) + q; break;
        case 'V': {
          // come-cotas: IR do fundo pago em cotas — reduz quantidade e custo, não é venda
          if (/^Come-cotas/.test(t.origin || '')) { const sh = p.q > 1e-9 ? Math.min(1, q / p.q) : 0; p.cost -= p.cost * sh; p.q -= q; p.brokers[t.broker] = b - q; break; }
          const pm = p.q > 1e-9 ? p.cost / p.q : 0;
          const qL = Math.max(0, Math.min(q, p.q)), qS = q - qL; // parte coberta pela posição; o resto é venda a descoberto
          const vL = q ? v * qL / q : 0, fL = q ? fees * qL / q : 0;
          if (qL > 1e-9) {
            const costOut = pm * qL, gain = vL - fL - costOut;
            p.q -= qL; p.cost -= costOut; p.realized += gain;
            sales.push({ id: t.id, date: t.date, code: t.code, broker: t.broker, q: qL, v: vL, fees: fL, irrf: Number(t.irrf) || 0, cost: costOut, gain, pm });
          }
          if (qS > 1e-9) { p.q -= qS; p.cost -= (v - fees) * qS / q; } // descoberto: custo negativo guarda o valor recebido
          p.sold += v; p.brokers[t.broker] = b - q;
          break;
        }
      }
      if (Math.abs(p.q) < 1e-6) { p.q = 0; p.cost = 0; }
    }
    for (const k in pos) {
      const p = pos[k];
      p.pm = p.q > 1e-9 ? p.cost / p.q : 0;
      for (const b in p.brokers) if (Math.abs(p.brokers[b]) < 1e-6) delete p.brokers[b];
    }
    return { pos, sales };
  };

  // Marca vendas de day trade: compra e venda do mesmo ativo, no mesmo dia e corretora.
  E.dayTrades = function (txs) {
    const g = {};
    for (const t of txs) {
      if (t.type !== 'C' && t.type !== 'V') continue;
      const k = `${t.date}|${t.code}|${t.broker}`;
      (g[k] ||= { C: [], V: [] })[t.type].push(t);
    }
    const out = {};
    for (const k in g) {
      const { C, V } = g[k];
      if (!C.length || !V.length) continue;
      const qc = C.reduce((s, t) => s + t.q, 0), qv = V.reduce((s, t) => s + t.q, 0);
      const qd = Math.min(qc, qv);
      const vc = C.reduce((s, t) => s + t.v + (t.fees || 0), 0), vv = V.reduce((s, t) => s + t.v - (t.fees || 0), 0);
      out[k] = { qd, gain: qd * (vv / qv - vc / qc), vendas: qd * (vv / qv), share: qd / qv };
    }
    return out;
  };

  // Preço do ativo numa data: histórico > interpolação entre preços conhecidos > último preço.
  E.priceAt = function (code, date, ctx) {
    const h = ctx.history[code];
    if (h && h.length) {
      // busca binária pelo último ponto <= date
      let lo = 0, hi = h.length - 1, ans = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid][0] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
      if (ans >= 0 && daysBetween(h[ans][0], date) <= 45) return h[ans][1] * (ctx.unadjust ? ctx.unadjust(code, date) : 1);
    }
    const pts = ctx.knownPoints[code];
    if (!pts || !pts.length) return null;
    if (date <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (date <= pts[i][0]) {
        const [d0, p0] = pts[i - 1], [d1, p1] = pts[i];
        const f = daysBetween(d0, date) / Math.max(1, daysBetween(d0, d1));
        return p0 > 0 && p1 > 0 ? p0 * Math.pow(p1 / p0, f) : p0 + (p1 - p0) * f;
      }
    }
    return pts[pts.length - 1][1];
  };
  function daysBetween(a, b) { return (Date.parse(b) - Date.parse(a)) / 86400000; }
  E.daysBetween = daysBetween;

  // Pontos conhecidos: preços das transações + cotação atual (usado quando não há histórico).
  E.knownPoints = function (txs, quotes) {
    const pts = {};
    for (const t of txs) {
      if (!(t.type === 'C' || t.type === 'V' || t.type === 'SUB') || !(t.p > 0)) continue;
      (pts[t.code] ||= []).push([t.date, t.p]);
    }
    // descarta preços de negócio absurdos para o ativo (ex.: venda de direito de subscrição a R$ 0,30 lançada no
    // FII de R$ 100): mais de 5× abaixo ou acima da mediana dos negócios do mesmo código
    for (const c in pts) {
      const v = pts[c].map((x) => x[1]).sort((a, b) => a - b); const med = v[v.length >> 1];
      if (v.length >= 3) pts[c] = pts[c].filter(([, p]) => p > med / 5 && p < med * 5);
    }
    for (const c in quotes) if (quotes[c] && quotes[c].price > 0) (pts[c] ||= []).push([quotes[c].date || E.today(), quotes[c].price]);
    for (const c in pts) {
      pts[c].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      // um ponto por dia (média)
      const m = new Map();
      for (const [d, p] of pts[c]) { const x = m.get(d) || [0, 0]; m.set(d, [x[0] + p, x[1] + 1]); }
      pts[c] = [...m.entries()].map(([d, [s, n]]) => [d, s / n]);
    }
    return pts;
  };

  // Saneamento do histórico do Yahoo. O Yahoo às vezes traz cotações de B3 em escala errada (desdobramentos e
  // grupamentos aplicados duas vezes, ou não aplicados, e saltos de 10× ou 100× em alguns meses). As quantidades
  // vindas do StatusInvest já estão ajustadas por esses eventos, então o histórico precisa concordar com os preços
  // efetivamente pagos (transações) e com a cotação atual. Cada ponto é comparado com a interpolação entre esses
  // preços conhecidos: escala geral errada é corrigida por um fator único; pontos isolados fora da faixa plausível
  // são trocados pela interpolação.
  // Os fechamentos do Yahoo vêm corrigidos por desdobramentos, grupamentos e bonificações (todos tratados como
  // "split"); multiplicar cada preço pelos fatores dos eventos posteriores devolve o preço negociado na época.
  E.desfazSplits = function (hist, splits) {
    const sp = (splits || []).filter((x) => x && x.date && x.factor > 0 && x.factor !== 1).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!hist || !sp.length) return hist;
    return hist.map(([d, p]) => { let f = 1; for (const x of sp) if (x.date > d) f *= x.factor; return [d, p * f]; });
  };
  // Quais desses eventos desfazer, conforme a forma como as operações estão registradas: se a posição existia na data e
  // não há lançamento do evento (desdobramento, grupamento ou bonificação), as notas antigas já estão na base corrigida
  // (como o CEI e a B3 mostram) e o histórico fica como o Yahoo entrega; sem posição na data, vale o preço da época.
  E.splitsEfetivos = function (splits, txsDoAtivo) {
    const sp = (splits || []).filter((x) => x && x.date && x.factor > 0 && x.factor !== 1);
    if (!sp.length) return [];
    const txs = txsDoAtivo || [], ev = txs.filter((t) => t.type === 'DESD' || t.type === 'GRUP' || t.type === 'BON').map((t) => t.date);
    const code = txs.length ? txs[0].code : null;
    return sp.filter((x) => {
      if (ev.some((d) => Math.abs(daysBetween(d, x.date)) <= 20)) return true;
      if (!code) return true;
      const p = E.positions(txs, { until: E.isoAdd(x.date, -1) }).pos[code];
      return !(p && p.q > 1e-9);
    });
  };
  E.cleanHistory = function (code, hist, pts) {
    const info = { code, scale: 1, replaced: 0, points: hist ? hist.length : 0 };
    if (!hist || !hist.length || !pts || !pts.length) return { hist, info };
    const interp = (d) => {
      if (d <= pts[0][0]) return pts[0][1];
      for (let i = 1; i < pts.length; i++) if (d <= pts[i][0]) {
        const [d0, p0] = pts[i - 1], [d1, p1] = pts[i];
        const f = daysBetween(d0, d) / Math.max(1, daysBetween(d0, d1));
        return p0 > 0 && p1 > 0 ? p0 * Math.pow(p1 / p0, f) : p0 + (p1 - p0) * f;
      }
      return pts[pts.length - 1][1];
    };
    const near = (d) => pts.reduce((m, [x]) => Math.min(m, Math.abs(daysBetween(x, d))), Infinity);
    // fator de escala: mediana de (histórico ÷ preço conhecido) nos meses com negócio ou cotação
    const ratios = [];
    for (const [d, p] of hist) if (p > 0 && near(d) <= 31) { const r = p / interp(d); if (r > 0 && isFinite(r)) ratios.push(r); }
    ratios.sort((a, b) => a - b);
    // não reescala quando o ponto conhecido mais recente (em geral a cotação atual) já concorda com o histórico:
    // a discordância está em notas antigas registradas em outra base, não no histórico
    const ult = pts[pts.length - 1], hUlt = hist.filter(([d]) => d <= ult[0]).pop();
    const recenteOk = hUlt && Math.abs(daysBetween(hUlt[0], ult[0])) <= 10 && hUlt[1] > 0 && ult[1] > 0 && Math.abs(hUlt[1] / ult[1] - 1) < 0.15;
    if (ratios.length && !recenteOk) {
      const med = ratios[ratios.length >> 1];
      if (med > 1.3 || med < 0.77) info.scale = 1 / med;
    }
    // histórico com trecho em outra base (ex.: Yahoo com fator errado num período antigo, enquanto as notas e a cotação
    // recentes concordam): fator local, só onde pelo menos duas notas vizinhas discordam no mesmo sentido em mais de 15 %
    let local = null;
    if (recenteOk) {
      const hAt = (d) => { let r = null; for (const x of hist) { if (x[0] > d) break; r = x; } return r && Math.abs(daysBetween(r[0], d)) <= 7 ? r[1] : null; };
      const rk = pts.map(([d, p]) => { const h = hAt(d); return [d, h > 0 && p > 0 ? p / h : null]; }).filter((x) => x[1] != null);
      const fora = (r) => Math.abs(r - 1) > 0.15;
      const fk = rk.map(([d, r], i) => { const viz = [rk[i - 1], rk[i + 1]].filter(Boolean); return [d, fora(r) && viz.some((v) => fora(v[1]) && (v[1] > 1) === (r > 1)) ? r : 1]; });
      if (fk.some((x) => x[1] !== 1)) {
        info.local = fk.filter((x) => x[1] !== 1).length;
        local = (d) => {
          if (d <= fk[0][0]) return fk[0][1];
          for (let i = 1; i < fk.length; i++) if (d <= fk[i][0]) { const [d0, a] = fk[i - 1], [d1, b] = fk[i]; const f = daysBetween(d0, d) / Math.max(1, daysBetween(d0, d1)); return a * Math.pow(b / a, f); }
          return fk[fk.length - 1][1];
        };
      }
    }
    const out = hist.map(([d, p]) => {
      let x = p * info.scale * (local ? local(d) : 1);
      const ref = interp(d); const r = x / ref; const dist = near(d);
      // perto de um preço conhecido a tolerância é menor; longe, aceita oscilações maiores do mercado
      const lim = dist <= 45 ? 1.8 : dist <= 400 ? 3 : 5;
      if (!(r > 0) || r > lim || r < 1 / lim) { x = ref; info.replaced++; }
      return [d, x];
    });
    return { hist: out, info };
  };

  // Série mensal de patrimônio, aportes, proventos e rentabilidade (Dietz modificado, encadeado).
  E.monthlySeries = function (state, opts = {}) {
    const txs = opts.broker ? state.transactions.filter((t) => t.broker === opts.broker) : state.transactions;
    if (!txs.length) return [];
    const kp = E.knownPoints(state.transactions, state.quotes || {});
    // históricos do Yahoo vêm ajustados por desdobramentos; volta ao preço da época quando há evento lançado depois
    const splitEv = {};
    for (const t of state.transactions) if (t.type === 'DESD' || t.type === 'GRUP') (splitEv[t.code] ||= []).push([t.date, t.q || 1]);
    const unadj = (code, date) => { let f = 1; for (const [d, q] of splitEv[code] || []) if (d > date) f *= q; return f; };
    const hist = {}; const diag = [];
    // usa o histórico diário quando existe (mais preciso); senão o mensal
    const srcHist = Object.assign({}, state.history || {}, state.historyD || {});
    for (const c in srcHist) {
      // com os eventos do Yahoo (inclui bonificações), desfaz só os que as notas refletem; senão, os desdobramentos lançados
      const spY = ((state.marketEvents || {})[c] || {}).splits;
      const ef = spY && spY.length ? E.splitsEfetivos(spY, state.transactions.filter((t) => t.code === c)) : null;
      let r;
      const F = (d) => { let f = 1; if (ef) { for (const x of ef) if (x.date > d) f *= x.factor; } else f = unadj(c, d); return f; };
      // o filtro de preços absurdos (mediana) descarta negócios de um ativo que de fato desabou (ex.: IRBR3, TCSA3);
      // os que batem com o fechamento do dia no Yahoo voltam a valer como pontos conhecidos
      {
        const h = srcHist[c] || [], yEm = (d) => { let lo = 0, hi = h.length - 1, r0 = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (h[m][0] <= d) { r0 = h[m][1]; lo = m + 1; } else hi = m - 1; } return r0; };
        const tem = new Set((kp[c] || []).map((x) => x[0]));
        const extra = state.transactions.filter((t) => t.code === c && (t.type === 'C' || t.type === 'V' || t.type === 'SUB') && t.p > 0 && !tem.has(t.date)).filter((t) => { const y = yEm(t.date); return y > 0 && Math.abs(t.p / (y * F(t.date)) - 1) < 0.15; }).map((t) => [t.date, t.p]);
        if (extra.length) kp[c] = [...(kp[c] || []), ...extra].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      }
      if (ef) { // limpa na base do Yahoo (notas da época ÷ fatores posteriores) e só depois volta ao preço da época
        r = E.cleanHistory(c, srcHist[c] || [], kp[c] && kp[c].map(([d, p]) => [d, p / F(d)]));
        r.hist = E.desfazSplits(r.hist, ef);
      } else r = E.cleanHistory(c, (srcHist[c] || []).map(([d, p]) => [d, p * unadj(c, d)]), kp[c]);
      hist[c] = r.hist;
      if (r.info.scale !== 1 || r.info.replaced) diag.push(r.info);
    }
    const ctx = { history: hist, knownPoints: kp };
    const sorted = E.sortTx(txs);
    const start = E.monthKey(sorted[0].date);
    const end = E.monthKey(opts.until || E.today());
    const provByMonth = {};
    for (const p of state.proventos) {
      if (p.status !== 'pago') continue;
      if (opts.broker && p.broker !== opts.broker) continue;
      const m = E.monthKey(p.pag); provByMonth[m] = (provByMonth[m] || 0) + p.liq;
    }
    const rfByMonth = {};
    const out = [];
    let i = 0;
    const pos = {};
    const cost = {}, convPend = {};
    let prevValue = 0, acc = 1;
    for (let ym = start; ym <= end; ym = E.addMonths(ym, 1)) {
      const me = ym === end && !opts.until ? E.today() : E.monthEnd(ym);
      let flow = 0, buys = 0, sells = 0;
      while (i < sorted.length && sorted[i].date <= me) {
        const t = sorted[i++];
        const s = { C: 1, SUB: 1, BON: 1, CONV_E: 1, V: -1, CONV_S: -1 }[t.type] || 0;
        if (t.type === 'DESD' || t.type === 'GRUP') { pos[t.code] = (pos[t.code] || 0) * (t.q || 1); continue; }
        // custo das posições abertas (preço médio): compras somam, vendas tiram a parte proporcional
        const q0 = pos[t.code] || 0;
        // mesmas regras de custo de E.positions (o valor aplicado do gráfico termina no do cartão): na conversão, o custo
        // que sai (CONV_S) passa inteiro ao ativo recebido (CONV_E) da mesma data
        if (t.type === 'CONV_E') { const pend = convPend[t.date]; cost[t.code] = (cost[t.code] || 0) + (pend && pend.length ? pend.shift() : (t.v || 0)); }
        else if (s > 0) cost[t.code] = (cost[t.code] || 0) + (t.v || 0) + (t.type === 'C' || t.type === 'SUB' ? t.fees || 0 : 0);
        else if (s < 0 && q0 > 1e-9) { const antes = cost[t.code] || 0; cost[t.code] = antes * Math.max(0, 1 - t.q / q0); if (t.type === 'CONV_S') (convPend[t.date] ||= []).push(antes - cost[t.code]); }
        if (t.type === 'AMORT') cost[t.code] = Math.max(0, (cost[t.code] || 0) - (t.v || 0));
        pos[t.code] = q0 + s * t.q;
        if (Math.abs(pos[t.code]) < 1e-6) cost[t.code] = 0;
        if (t.type === 'C' || t.type === 'SUB') { flow += t.v + (t.fees || 0); buys += t.v + (t.fees || 0); }
        if (t.type === 'V') { flow -= t.v - (t.fees || 0) - (t.irrf || 0); sells += t.v; }
        // amortização: só abate o custo; o dinheiro recebido já entra pelos proventos (contá-la aqui dobraria o retorno)
      }
      let value = 0;
      const byCat = {}, byAsset = {}, invCat = {};
      for (const c in pos) {
        const q = pos[c];
        if (Math.abs(q) < 1e-6) continue;
        const cat = (state.assets[c] || {}).cat || 'acao';
        // o custo entra mesmo sem cotação no mês (o valor aplicado não depende de preço)
        invCat[cat] = (invCat[cat] || 0) + (cost[c] || 0);
        const pr = E.priceAt(c, me, ctx);
        if (pr == null) continue;
        const val = q * pr;
        value += val; byAsset[c] = val;
        byCat[cat] = (byCat[cat] || 0) + val;
      }
      const prov = provByMonth[ym] || 0;
      const base = prevValue + flow / 2;
      const ret = base > 1 ? (value - prevValue - flow + prov) / base : 0;
      acc *= 1 + ret;
      out.push({ ym, date: me, value, flow, buys, sells, prov, ret, acc: acc - 1, byCat, byAsset, invCat });
      prevValue = value;
    }
    out.diag = diag;
    // Rentabilidade pelo sistema de cotas (como o StatusInvest): a carteira é tratada como um fundo; a cada dia
    // a cota varia pelo resultado do dia (preços + proventos), e aportes e resgates compram ou vendem cotas pelo
    // valor do dia, sem mexer na rentabilidade.
    const cota = E.cotaDaily(state, txs, ctx, opts);
    out.daily = cota.daily;
    let prevC = 1;
    for (const m of out) {
      const c = cota.byMonth[m.ym];
      if (c == null) continue;
      m.retDietz = m.ret; m.ret = c / prevC - 1; m.acc = c - 1; prevC = c;
    }
    return out;
  };

  E.cotaDaily = function (state, txs, ctx, opts = {}) {
    const sorted = E.sortTx(txs);
    const provByDay = {};
    for (const p of state.proventos) {
      if (p.status !== 'pago' || !(p.liq > 0)) continue;
      if (opts.broker && p.broker !== opts.broker) continue;
      provByDay[p.pag] = (provByDay[p.pag] || 0) + p.liq;
    }
    const end = opts.until || E.today();
    const daily = []; const byMonth = {};
    const pos = {};
    let i = 0, cota = 1, prevV = 0;
    let d = sorted[0].date;
    while (d <= end) {
      let flow = 0, out = provByDay[d] || 0;
      while (i < sorted.length && sorted[i].date <= d) {
        const t = sorted[i++];
        if (t.type === 'DESD' || t.type === 'GRUP') { pos[t.code] = (pos[t.code] || 0) * (t.q || 1); continue; }
        const s = { C: 1, SUB: 1, BON: 1, CONV_E: 1, V: -1, CONV_S: -1 }[t.type] || 0;
        pos[t.code] = (pos[t.code] || 0) + s * t.q;
        if (t.type === 'C' || t.type === 'SUB') flow += t.v + (t.fees || 0);
        else if (t.type === 'V') flow -= t.v - (t.fees || 0) - (t.irrf || 0);
        // amortização: o dinheiro já entra pelos proventos do dia (provByDay)
      }
      let V = 0;
      for (const c in pos) {
        const q = pos[c]; if (Math.abs(q) < 1e-6) continue;
        const pr = E.priceAt(c, d, ctx); if (pr != null) V += q * pr;
      }
      // resultado do dia sobre o patrimônio do dia anterior; aportes e resgates do dia entram pelo valor pago/recebido
      if (prevV > 1) {
        let r = (V - flow + out) / prevV - 1;
        if (!isFinite(r)) r = 0;
        cota *= 1 + r;
      } else if (flow > 1) {
        cota *= V / flow; // primeiro dia: diferença entre o preço pago e o fechamento
      }
      if (V > 1 || daily.length) daily.push([d, cota, V]);
      byMonth[d.slice(0, 7)] = cota;
      prevV = V;
      d = E.isoAdd(d, 1);
    }
    return { daily, byMonth };
  };

  // Proventos: agregações para a tela de proventos.
  // data de m meses atrás (mesmo dia; fim do mês quando o dia não existe); usada como início exclusivo de janelas
  E.mesesAtras = function (hoje, m) {
    const [y, mo, d] = hoje.split('-').map(Number);
    const alvo = new Date(Date.UTC(y, mo - 1 - m, 1)); const ult = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(d, ult)); return alvo.toISOString().slice(0, 10);
  };
  E.proventosStats = function (state, opts = {}) {
    const list = state.proventos.filter((p) => !opts.broker || p.broker === opts.broker);
    const today = E.today();
    // janela móvel: de hoje menos m meses (exclusive) até hoje — 12 meses são 12 meses, nos dois apps e em todos os cartões
    const ago = (m) => E.mesesAtras(today, m);
    const recv = list.filter((p) => p.status === 'pago');
    const sum = (a) => a.reduce((s, p) => s + p.liq, 0);
    const st = {
      total: sum(recv), provisionado: sum(list.filter((p) => p.status !== 'pago')),
      m6: sum(recv.filter((p) => p.pag > ago(6) && p.pag <= today)), m12: sum(recv.filter((p) => p.pag > ago(12) && p.pag <= today)), m24: sum(recv.filter((p) => p.pag > ago(24) && p.pag <= today)),
      byMonth: {}, byCat: {}, byAsset: {}, byYear: {},
    };
    for (const p of list) {
      const base = opts.byDataCom ? p.dataCom : p.pag;
      if (!base) { // provisionado ainda sem data de pagamento: entra no total a receber e no ativo, não no gráfico por mês
        const cat0 = (state.assets[p.code] || {}).cat || 'acao';
        (st.byAsset[p.code] ||= { code: p.code, cat: cat0, total: 0, m12: 0, prov: 0, last: null, perShare12: 0 }).prov += p.liq;
        continue;
      }
      const ym = E.monthKey(base);
      const cat = (state.assets[p.code] || {}).cat || 'acao';
      (st.byMonth[ym] ||= { total: 0, cats: {}, prov: 0 });
      if (p.status === 'pago') { st.byMonth[ym].total += p.liq; st.byMonth[ym].cats[cat] = (st.byMonth[ym].cats[cat] || 0) + p.liq; }
      else st.byMonth[ym].prov += p.liq;
      const y = ym.slice(0, 4);
      if (p.status === 'pago') st.byYear[y] = (st.byYear[y] || 0) + p.liq;
      const a = (st.byAsset[p.code] ||= { code: p.code, cat, total: 0, m12: 0, prov: 0, last: null, perShare12: 0 });
      if (p.status === 'pago') {
        a.total += p.liq;
        if (p.pag > ago(12) && p.pag <= today) { a.m12 += p.liq; }
        if (!a.last || p.pag > a.last.pag) a.last = p;
        if (p.status === 'pago') st.byCat[cat] = (st.byCat[cat] || 0) + p.liq;
      } else a.prov += p.liq;
      if (p.dataCom > ago(12)) a.perShare12 += p.unit;
    }
    return st;
  };

  // Imposto de renda sobre ganho de capital (renda variável) — apuração mensal.
  E.irMensal = function (state) {
    const { sales } = E.positions(state.transactions);
    const dts = E.dayTrades(state.transactions);
    const months = {};
    // direitos de subscrição (BTLG12, MXRF12, ITSA1…): pela SC COSIT nº 166/2021, a alienação em bolsa de direitos
    // de preferência — de ações ou de FII — entra no ganho líquido das operações comuns, à alíquota de 15 %, sem a
    // isenção de R$ 20 mil (que vale só para ações) e compensável com o prejuízo das operações comuns.
    const isDireito = (c) => /^[A-Z]{4}1[2-9]$/.test(c) || /^[A-Z]{4}[12]$/.test(c);
    const cat = (c) => (isDireito(c) ? 'direito' : (state.assets[c] || {}).cat || 'acao');
    for (const s of sales) {
      const c = cat(s.code);
      if (c === 'tesouro' || c === 'fundo' || c === 'rendafixa') continue;
      if (c === 'etf' && E.ETF_RF.has(s.code)) continue;
      const ym = E.monthKey(s.date);
      const m = (months[ym] ||= { ym, vendasAcoes: 0, comum: 0, acoesGanho: 0, etf: 0, direitos: 0, fii: 0, dt: 0, irrf: 0, vendasTotal: 0, ops: [] });
      const dt = dts[`${s.date}|${s.code}|${s.broker}`];
      const share = dt ? dt.share : 0;
      const gDt = dt ? dt.gain * (s.q / (dt.qd / dt.share)) : 0;
      const gSwing = s.gain * (1 - share);
      m.dt += gDt;
      if (c === 'fii') m.fii += gSwing;
      else if (c === 'direito') m.direitos += gSwing;
      else if (c === 'etf' || c === 'bdr') m.etf += gSwing;
      else { m.acoesGanho += gSwing; m.vendasAcoes += s.v * (1 - share); }
      m.vendasTotal += s.v;
      // IRRF: 0,005 % sobre as vendas comuns e 1 % sobre o ganho do day trade
      m.irrf += s.v * (1 - share) * 0.00005 + Math.max(0, gDt) * 0.01;
      m.ops.push(s);
    }
    const out = [];
    let lossComum = 0, lossFii = 0, lossDt = 0, carry = 0;
    for (const ym of Object.keys(months).sort()) {
      const m = months[ym];
      m.isento = m.vendasAcoes <= 20000;
      const acoesTrib = m.isento ? Math.min(0, m.acoesGanho) : m.acoesGanho;
      m.isentoValor = m.isento ? Math.max(0, m.acoesGanho) : 0;
      let baseC = acoesTrib + m.etf + m.direitos;
      if (baseC > 0) { const u = Math.min(baseC, lossComum); baseC -= u; lossComum -= u; } else { lossComum += -baseC; baseC = 0; }
      let baseF = m.fii;
      if (baseF > 0) { const u = Math.min(baseF, lossFii); baseF -= u; lossFii -= u; } else { lossFii += -baseF; baseF = 0; }
      let baseD = m.dt;
      if (baseD > 0) { const u = Math.min(baseD, lossDt); baseD -= u; lossDt -= u; } else { lossDt += -baseD; baseD = 0; }
      m.impComum = baseC * 0.15; m.impFii = baseF * 0.2; m.impDt = baseD * 0.2;
      m.imposto = Math.max(0, m.impComum + m.impFii + m.impDt - m.irrf);
      m.lossComum = lossComum; m.lossFii = lossFii; m.lossDt = lossDt;
      const devido = m.imposto + carry;
      m.darf = devido >= 10 ? r2(devido) : 0;
      carry = devido >= 10 ? 0 : devido;
      m.acumulado = carry;
      out.push(m);
    }
    return out;
  };

  // DARF código 6015 (ganhos líquidos em renda variável, pessoa física). Vencimento: último dia útil do mês seguinte
  // (feriados nacionais não considerados). Atraso: multa de 0,33 % ao dia (máx. 20 %) e juros = Selic acumulada dos
  // meses entre o vencimento e o pagamento + 1 % no mês do pagamento.

  // Taxa interna de retorno anual (XIRR) para fluxos [data, valor]; null se não houver solução
  E.xirr = function (flows) {
    const f = flows.filter((x) => x[1] && isFinite(x[1])).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (f.length < 2 || !f.some((x) => x[1] > 0) || !f.some((x) => x[1] < 0)) return null;
    const t0 = Date.parse(f[0][0]); const yrs = f.map((x) => (Date.parse(x[0]) - t0) / 31557600000);
    const npv = (r) => f.reduce((a, x, i) => a + x[1] / Math.pow(1 + r, yrs[i]), 0);
    let lo = -0.9999, hi = 10, vlo = npv(lo), vhi = npv(hi);
    if (vlo * vhi > 0) return null;
    for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2, v = npv(mid); if (Math.abs(v) < 1e-7) return mid; if (v * vlo > 0) { lo = mid; vlo = v; } else hi = mid; }
    return (lo + hi) / 2;
  };
  // data ISO (aaaa-mm-dd) de um instante em milissegundos ou de uma string de data
  E.isoDate = (x) => (typeof x === 'number' ? new Date(x - new Date(x).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(x).slice(0, 10));
  E.darfVencimento = function (ym) {
    const [y, m] = E.addMonths(ym, 1).split('-').map(Number);
    const d = new Date(Date.UTC(y, m, 0)); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  E.darfCalculo = function (principal, ym, pagamento, selic) {
    const venc = E.darfVencimento(ym);
    if (pagamento <= venc) return { venc, dias: 0, multa: 0, juros: 0, jurosPct: 0, total: principal };
    const dias = Math.round((Date.parse(pagamento) - Date.parse(venc)) / 864e5);
    const multa = Math.min(0.2, 0.0033 * dias) * principal;
    let pct = 0; const ini = E.addMonths(venc.slice(0, 7), 1), fimM = pagamento.slice(0, 7);
    for (let k = ini; k < fimM; k = E.addMonths(k, 1)) pct += (selic && selic[k]) || 0;
    if (fimM > venc.slice(0, 7)) pct += 1;
    const juros = principal * pct / 100;
    return { venc, dias, multa: r2(multa), juros: r2(juros), jurosPct: pct, total: r2(principal + multa + juros) };
  };

  E.bensDireitos = function (state, year) {
    const { pos } = E.positions(state.transactions, { until: `${year}-12-31` });
    const code = (c) => {
      const a = state.assets[c] || {};
      switch (a.cat) {
        case 'acao': return '03-01'; case 'fii': return '07-03';
        case 'etf': return E.ETF_RF.has(c) ? '07-08' : '07-09';
        case 'bdr': return '04-04'; case 'tesouro': return '04-02';
        case 'fundo': return '07-01'; case 'rendafixa': return '04-02';
        default: return '99-99';
      }
    };
    const prev = E.positions(state.transactions, { until: `${year - 1}-12-31` }).pos;
    const rows = [];
    for (const c of new Set([...Object.keys(pos), ...Object.keys(prev)])) {
      const p = pos[c] || { q: 0, cost: 0, brokers: {} }, pp = prev[c] || { q: 0, cost: 0 };
      if (p.q < 1e-9 && pp.q < 1e-9) continue;
      rows.push({ code: c, name: (state.assets[c] || {}).name || c, cat: (state.assets[c] || {}).cat, grupo: code(c), q: p.q, cost: p.cost, prevCost: pp.cost, prevQ: pp.q, brokers: Object.keys(p.brokers || {}) });
    }
    return rows.sort((a, b) => a.grupo.localeCompare(b.grupo) || a.code.localeCompare(b.code));
  };

  E.rendimentosAno = function (state, year) {
    const out = { isentos: {}, jcp: {}, rendTrib: {}, aluguel: {}, amort: {} };
    // aluguel (BTC): a declaração leva a remuneração menos o IR retido; a corretagem do aluguel não se deduz
    const notasBTC = new Map((state.aluguel || []).map((a) => [a.id, a]));
    for (const p of state.proventos) {
      if (p.status !== 'pago' || !p.pag.startsWith(String(year))) continue;
      const k = p.code;
      if (p.type === 'JCP') out.jcp[k] = (out.jcp[k] || 0) + p.liq;
      else if (p.type === 'REND_TRIB') out.rendTrib[k] = (out.rendTrib[k] || 0) + p.liq;
      else if (p.type === 'ALUGUEL') { const a = notasBTC.get(p.id); out.aluguel[k] = (out.aluguel[k] || 0) + (a && a.remuneracao != null ? a.remuneracao - (a.irrf || 0) : p.liq); }
      // amortização e restituição de capital não são rendimento: abatem o custo de aquisição (Bens e direitos)
      else if (p.type === 'AMORT') out.amort[k] = (out.amort[k] || 0) + p.liq;
      else out.isentos[k] = (out.isentos[k] || 0) + p.liq;
    }
    return out;
  };

  // Conciliação entre negócios das notas e lançamentos.
  // Código do direito de subscrição de um negócio marcado "DM" (ex.: "FII BTLG BTLG12 DM" → BTLG12; sem código → FII com final 12).
  E.rightCode = (spec, code) => ((String(spec || '').match(/\b([A-Z]{4}1[2-9])\b/) || [])[1]) || String(code || '').replace(/11$/, '12');
  E.reconcile = function (state) {
    const txs = state.transactions.filter((t) => (t.type === 'C' || t.type === 'V') && ['acao', 'fii', 'etf', 'bdr'].includes((state.assets[t.code] || {}).cat));
    const notas = state.notas.filter((n) => n.code);
    const key = (d, c, s) => `${d}|${c}|${s}`;
    const A = {}, S = {};
    // a mesma nota pode estar em dois arquivos (avulsa e reenvio mensal da Rico/XP): conta uma vez só
    const vistos = {};
    for (const n of notas) {
      // Rico e XP são a mesma corretora: a nota mensal consolidada (XPINC_NOTA_NEGOCIACAO…) sai como Rico e a avulsa
      // como XP, às vezes com número diferente em uma unidade; o negócio é o mesmo
      const grp = n.broker === 'RICO' || n.broker === 'XP' ? 'XP' : n.broker;
      const sig = `${grp}|${n.date}|${n.code}|${n.cv}|${n.q}|${n.v}`;
      const orig = `${n.file}|${n.broker}`;
      if (vistos[sig] && vistos[sig] !== orig) continue;
      vistos[sig] = orig;
      if (n.subscricao && n.cv === 'C') continue; // compra de direito: o custo entra na subscrição exercida, não vira lançamento
      const nc = n.subscricao ? E.rightCode(n.spec, n.code) : n.code;
      const k = key(n.date, nc, n.cv);
      const a = (A[k] ||= { date: n.date, code: nc, orig: n.code, side: n.cv, q: 0, v: 0, custos: 0, brokers: new Set(), notas: new Set(), specs: new Set(), items: [], sub: true });
      a.q += n.q; a.v += n.v; a.custos += n.custos || 0; a.brokers.add(n.broker); a.notas.add(n.nota); a.specs.add(n.spec); a.items.push(n);
      a.sub = a.sub && !!n.subscricao;
    }
    for (const t of txs) {
      const k = key(t.date, t.code, t.type);
      const s = (S[k] ||= { date: t.date, code: t.code, side: t.type, q: 0, v: 0, fees: 0, rows: [] });
      s.q += t.q; s.v += t.v; s.fees += t.fees || 0; s.rows.push(t);
    }
    const res = { ok: [], ajustado: [], divergente: [], soNota: [], soLanc: [], corretora: [] };
    const used = new Set();
    const firstNote = notas.reduce((m, n) => (n.date < m ? n.date : m), '9999');
    const tr = (state.settings && state.settings.transferencias) || [];
    const moved = (from, to) => tr.some((x) => x.de === from && x.para === to);
    const eq = (nb, lb) => nb === lb || (nb === 'RICO' && lb === 'XP') || (nb === 'XP' && lb === 'RICO') || moved(nb, lb) || (nb === 'RICO' && moved('XP', lb));
    const sameBroker = (a, s) => s.rows.some((r) => [...a.brokers].some((nb) => eq(nb, r.broker)));
    for (const k of Object.keys(A).sort()) {
      const a = A[k];
      let s = S[k];
      let shifted = null;
      if (!s) {
        for (let dd = -3; dd <= 3 && !s; dd++) {
          if (!dd) continue;
          const d2 = new Date(Date.parse(a.date) + dd * 86400000).toISOString().slice(0, 10);
          const k2 = key(d2, a.code, a.side);
          if (S[k2] && !used.has(k2) && Math.abs(S[k2].v - a.v) < 0.02 * a.v + 1) { s = S[k2]; shifted = d2; used.add(k2); }
        }
        if (!s) {
          // procura em qualquer data (até 400 dias) mesmo valor exato — possível erro de data
          for (const k2 in S) {
            const s2 = S[k2];
            if (used.has(k2) || s2.code !== a.code || s2.side !== a.side) continue;
            if (Math.abs(s2.v - a.v) < 0.01 && Math.abs(daysBetween(a.date, s2.date)) < 400) { s = s2; shifted = s2.date; used.add(k2); break; }
          }
        }
        if (!s) { res.soNota.push({ nota: a }); continue; }
        res.divergente.push({ nota: a, lanc: s, motivo: `data diferente (lançamento em ${fmtD(shifted)})`, fix: { kind: 'date', date: a.date } });
        continue;
      }
      used.add(k);
      const dv = Math.abs(s.v - a.v), dq = Math.abs(s.q - a.q);
      if (dv <= 0.05 && dq < 1e-6) {
        if (!sameBroker(a, s)) res.corretora.push({ nota: a, lanc: s });
        else res.ok.push({ nota: a, lanc: s });
      } else if (dv <= 0.05) {
        res.ajustado.push({ nota: a, lanc: s, fator: s.q / a.q });
      } else {
        res.divergente.push({ nota: a, lanc: s, motivo: dq < 1e-6 ? 'preço/valor diferente' : 'quantidade e valor diferentes', fix: { kind: 'value', q: a.q, v: a.v } });
      }
    }
    for (const k in S) if (!used.has(k)) res.soLanc.push({ lanc: S[k], antes: S[k].date < firstNote });
    res.soNota.sort((x, y) => (x.nota.date < y.nota.date ? -1 : 1));
    res.soLanc.sort((x, y) => (x.lanc.date < y.lanc.date ? -1 : 1));
    return res;
  };
  function fmtD(d) { return d ? d.split('-').reverse().join('/') : ''; }

  // ---------- Proventos anunciados (B3, Empresas Listadas: página pública, sem login) ----------
  // Fonte oficial dos proventos em dinheiro de cada emissor: data com (lastDatePrior), pagamento, valor bruto por
  // ação/cota e tipo, publicados no dia do anúncio. A Área do Investidor só os mostra dias depois.
  E.b3ListadosUrl = function (code, cat) {
    const b64 = (o) => (typeof btoa === 'function' ? btoa(JSON.stringify(o)) : Buffer.from(JSON.stringify(o)).toString('base64'));
    const raiz = code.slice(0, 4);
    return cat === 'fii'
      ? 'https://sistemaswebb3-listados.b3.com.br/fundsProxy/fundsCall/GetListedSupplementFunds/' + b64({ cnpj: '0', identifierFund: raiz, typeFund: 7 })
      : 'https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/' + b64({ issuingCompany: raiz, language: 'pt-br' });
  };
  // resposta da B3 → [{ code, dataCom, pag, type, rate, ref }] só da classe do código (ON, PN, unit, cota de FII)
  E.b3Anuncios = function (json, code, cat) {
    const x = Array.isArray(json) ? json[0] : json;
    const iso = (d) => { const m = String(d || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const num = (v) => +String(v || '0').replace(/\./g, '').replace(',', '.') || 0;
    const TIPO = (l) => (/JRS|JUROS/i.test(l) ? 'JCP' : /DIVID/i.test(l) ? 'DIV' : /RENDIMENTO/i.test(l) ? 'REND' : /AMORTIZ|RESTITUI/i.test(l) ? 'AMORT' : null);
    const suf = code.slice(4);
    const classe = cat === 'fii' ? /./ : suf === '3' ? /ACNOR/ : suf === '4' ? /ACNPR/ : suf === '5' ? /ACNPA/ : suf === '6' ? /ACNPB/ : suf === '11' ? /CDAM|UNT|CTF/ : /./;
    const out = [];
    for (const d of (x && x.cashDividends) || []) {
      const type = TIPO(d.label || ''), isin = String(d.isinCode || d.assetIssued || '');
      if (!type || !classe.test(isin)) continue;
      const rate = num(d.rate), dataCom = iso(d.lastDatePrior);
      if (!(rate > 0) || !dataCom) continue;
      // a B3 usa 31/12/9999 para pagamento ainda sem data: fica sem data (provisionado "a definir")
      const pg = iso(d.paymentDate);
      out.push({ code, dataCom, pag: pg && pg < '9000' ? pg : '', type, rate, ref: d.relatedTo || '' });
    }
    return out;
  };
  // Cruza os anúncios com as posições e os proventos já lançados. Para cada anúncio com pagamento recente ou futuro
  // (ou ainda sem data), a quantidade é a posição no fim da data com, por corretora. Se já existe um provento
  // equivalente (mesmo ativo e tipo, data com ou pagamento com até 3 dias de diferença e valor com até 1 % ou
  // R$ 0,05), ele só recebe a data com oficial quando não a tinha; senão, entra um novo, provisionado. JCP: IR de
  // 17,5 % (pagamentos desde 2026) ou 15 %; centavos truncados, como a B3.
  E.aplicaAnuncios = function (state, txs, anuncios, hoje) {
    hoje ||= E.today();
    const perto = (a, b) => a && b && Math.abs(E.daysBetween(a, b)) <= 3;
    const corta = (v) => Math.floor(v * 100 + 1e-6) / 100;
    const familia = (t) => (t === 'JCP' ? 'JCP' : t === 'AMORT' ? 'AMORT' : 'DIV');
    const novos = [], ajustes = [], usados = new Set();
    for (const a of anuncios || []) {
      if (a.pag ? E.daysBetween(a.pag, hoje) > 45 : E.daysBetween(a.dataCom, hoje) > 120) continue;
      const pos = E.positions(txs, { until: a.dataCom }).pos[a.code];
      if (!pos || pos.q < 1e-9) continue;
      const brokers = Object.entries(pos.brokers || {}).filter(([, q]) => q > 1e-9);
      for (const [broker, q] of brokers.length ? brokers : [[null, pos.q]]) {
        const ir = a.type === 'JCP' ? ((a.pag || a.dataCom) >= '2026-01-01' ? 0.175 : 0.15) : 0;
        const bruto = corta(a.rate * q), liq = corta(a.rate * q * (1 - ir));
        const igual = (state.proventos || []).find((p) => !usados.has(p) && p.code === a.code && familia(p.type) === familia(a.type)
          && (!p.broker || !broker || p.broker === broker)
          && (perto(p.dataCom, a.dataCom) || (a.pag && perto(p.pag, a.pag)))
          && (Math.abs((p.liq || 0) - liq) <= Math.max(0.05, 0.01 * liq) || (p.q > 0 && p.bruto > 0 && Math.abs(p.bruto / p.q - a.rate) <= 0.01 * a.rate)));
        if (igual) {
          usados.add(igual);
          if (!igual.dataCom || (igual.dataCom === igual.pag && a.dataCom !== igual.pag)) ajustes.push({ p: igual, dataCom: a.dataCom });
          continue;
        }
        novos.push({ id: 'b3a-' + a.code + '-' + a.dataCom + '-' + (a.pag || 'x') + '-' + a.type + '-' + a.rate + '-' + (broker || ''), dataCom: a.dataCom, pag: a.pag || '', code: a.code, type: a.type, q, unit: q ? +(liq / q).toFixed(8) : 0, bruto, liq, broker: broker || undefined, status: a.pag && a.pag <= hoje ? 'pago' : 'provisionado', presumido: a.pag && a.pag <= hoje ? true : undefined, src: 'b3-anuncio', ref: a.ref });
      }
    }
    return { novos, ajustes };
  };
  // Provisionado cuja data de pagamento já chegou: a corretora já creditou. Passa a pago "a confirmar" (presumido)
  // até a movimentação da B3 trazer o pagamento, sem esperar a Área do Investidor, que atualiza com dias de atraso.
  // Um provento, um lançamento. O mesmo evento chega por até quatro caminhos — anúncio da B3 (Empresas Listadas),
  // eventos a receber da Área do Investidor, movimentação (o crédito de fato) e lançamentos antigos — e cada caminho
  // pode repetir o que outro já trouxe (os identificadores da B3 mudam de uma consulta para outra). Esta função junta
  // as cópias num lançamento só, em todo o app:
  // - mesmo grupo: mesmo ativo, mesma família (JCP; dividendo/rendimento; amortização), pagamento a até 3 dias e
  //   valor líquido igual (tolerância de R$ 0,05 ou 1 %);
  // - eventos distintos são os de data com conhecida e diferente (ISAE4 pagou três JCPs iguais em 07/12/2026, com
  //   datas com de 08/10, 09/11 e 25/11); cópias sem data com (data com = pagamento) se juntam a eles;
  // - a movimentação da B3 confirma o pagamento (deixa de ser "a confirmar") e dá o valor creditado;
  // - só mexe em grupos com algum lançamento vindo da B3; o histórico conferido antes fica como está.
  E.consolidaProventos = function (proventos, hoje) {
    hoje ||= E.today();
    const fam = (t) => (t === 'JCP' ? 'JCP' : t === 'AMORT' ? 'AMORT' : t === 'ALUGUEL' ? null : 'DIV');
    const daB3 = (p) => p.src === 'b3' || p.src === 'b3-anuncio' || !!p.b3Id;
    const semDataCom = (p) => !p.dataCom || p.dataCom === p.pag;
    // crédito visto na movimentação da B3 (b3ok); lançamentos antigos da movimentação não têm a marca, mas também não têm b3Id
    const credito = (p) => p.status === 'pago' && !p.presumido && (!!p.b3ok || (p.src === 'b3' && !p.b3Id && /^pb3/.test(p.id || '')));
    const perto = (a, b, d) => a && b && Math.abs(E.daysBetween(a, b)) <= d;
    const igualValor = (a, b) => Math.abs((a.liq || 0) - (b.liq || 0)) <= Math.max(0.05, 0.01 * Math.max(a.liq || 0, b.liq || 0));
    const fora = new Set(), log = [], dbr = (d) => String(d).split('-').reverse().join('/');
    // crédito somado: a movimentação às vezes traz num valor só dois ou mais proventos do mesmo ativo e dia (ex.: ISAE4,
    // 07/12/2026: "Reembolso" de R$ 187,08 = 2 JCPs de R$ 93,54 das ações emprestadas). O crédito confirma esses
    // proventos e não vira um provento a mais.
    for (const x of (proventos || []).filter((p) => p.pag && fam(p.type) && credito(p))) {
      if ((proventos || []).some((p) => p !== x && !fora.has(p) && p.code === x.code && perto(p.pag, x.pag, 3) && igualValor(p, x))) continue;
      const c = (proventos || []).filter((p) => p !== x && !fora.has(p) && fam(p.type) && p.code === x.code && perto(p.pag, x.pag, 3) && !credito(p) && (p.liq || 0) > 0 && p.liq < x.liq);
      let achou = null;
      const busca = (ini, soma, sel) => {
        if (achou) return;
        if (sel.length >= 2 && Math.abs(soma - x.liq) <= 0.02) { achou = sel.slice(); return; }
        if (sel.length >= 4) return;
        for (let k = ini; k < c.length; k++) if (soma + c[k].liq <= x.liq + 0.02) { sel.push(c[k]); busca(k + 1, soma + c[k].liq, sel); sel.pop(); }
      };
      busca(0, 0, []);
      if (!achou) continue;
      for (const p of achou) { p.status = 'pago'; delete p.presumido; p.b3ok = x.b3ok || x.pag; p.pag = x.pag; if (x.reembolso) p.reembolso = true; }
      fora.add(x);
      log.push(`${x.code}: crédito de R$ ${x.liq.toFixed(2).replace('.', ',')} em ${dbr(x.pag)} é a soma de ${achou.length} proventos, agora confirmados`);
    }
    const lista = (proventos || []).filter((p) => p.pag && fam(p.type) && !fora.has(p));
    const visto = new Set();
    for (const p0 of lista) {
      if (visto.has(p0)) continue;
      // grupo por ligação transitiva (mesmo ativo e família, pagamento perto e mesmo valor)
      const g = [p0]; visto.add(p0);
      for (let i = 0; i < g.length; i++) for (const q of lista) {
        if (visto.has(q) || q.code !== g[i].code || fam(q.type) !== fam(g[i].type)) continue;
        if (q.broker && g[i].broker && q.broker !== g[i].broker) continue;
        if (!perto(q.pag, g[i].pag, 3) || !igualValor(q, g[i])) continue;
        visto.add(q); g.push(q);
      }
      if (g.length < 2 || !g.some(daB3)) continue;
      // eventos com data com conhecida (cópias da mesma data com, a até 2 dias, são o mesmo evento)
      const alvos = [];
      for (const p of g.filter((x) => !semDataCom(x)).sort((a, b) => (a.dataCom < b.dataCom ? -1 : 1))) {
        const a = alvos.find((t) => perto(t.dataCom, p.dataCom, 2));
        if (a) (a.copias ||= []).push(p); else alvos.push(p);
      }
      const soltos = g.filter(semDataCom);
      const creditos = soltos.filter(credito);
      // sem data com conhecida: quantos eventos houve é o que a movimentação mostrou (ou um só)
      const extra = Math.max(creditos.length, alvos.length ? 0 : 1) - alvos.length;
      for (let k = 0; k < extra; k++) { const p = creditos[k] || soltos.find((x) => !alvos.includes(x)); if (p) alvos.push(p); }
      // distribui as cópias: primeiro os créditos da movimentação, depois o resto
      const resto = soltos.filter((x) => !alvos.includes(x)).sort((a, b) => credito(b) - credito(a));
      let i = 0;
      for (const p of resto) { const a = alvos[i % alvos.length]; (a.copias ||= []).push(p); i++; }
      for (const a of alvos) {
        const cs = a.copias || []; delete a.copias;
        if (!cs.length) continue;
        const todos = [a, ...cs];
        const cred = todos.find(credito);
        const q = Math.max(...todos.map((x) => x.q || 0));
        if (q) a.q = q;
        if (!a.broker) a.broker = (todos.find((x) => x.broker) || {}).broker;
        // confirmado antes de juntar: lançamento antigo pago (não presumido) ou crédito da movimentação; um "a receber" da
        // B3 (pb3 com b3Id) não confirma nada, mesmo gravado como pago
        const confirmado = todos.some((x) => x.status === 'pago' && !x.presumido && x.src !== 'b3-anuncio' && (x.confB3 || !(x.b3Id && /^pb3/.test(x.id || ''))));
        if (!a.b3Id) { const r = todos.find((x) => x.b3Id); if (r) a.b3Id = r.b3Id; }
        if (todos.some((x) => x.reembolso)) a.reembolso = true;
        if (todos.some(daB3) && a.src !== 'b3') a.src = 'b3';
        if (cred) { a.liq = cred.liq; a.pag = cred.pag; a.b3ok = cred.b3ok || cred.pag; if (cred.bruto > cred.liq || a.type !== 'JCP') a.bruto = Math.max(cred.bruto || 0, cred.liq); a.status = 'pago'; delete a.presumido; }
        else if (confirmado) { a.status = 'pago'; delete a.presumido; }
        else if (a.pag <= hoje) { a.status = 'pago'; a.presumido = true; }
        else { a.status = 'provisionado'; delete a.presumido; }
        if (a.q) a.unit = +(a.liq / a.q).toFixed(8);
        for (const c of cs) fora.add(c);
        log.push(`${a.code} ${a.type} de ${dbr(a.pag)}: ${cs.length} cópia(s) juntada(s)`);
      }
    }
    if (!fora.size) return { removidos: 0, log };
    const resto = proventos.filter((p) => !fora.has(p));
    proventos.length = 0; proventos.push(...resto);
    return { removidos: fora.size, log };
  };

  // Cotações de duas origens (a extensão e o GitHub Actions do celular): fica a mais nova. Mesma data de pregão:
  // ganha a origem atualizada por último (horário da coleta), para os dois apps mostrarem o mesmo patrimônio.
  E.juntaCotacoes = function (dest, destAt, src, srcAt) {
    let n = 0;
    for (const c in src || {}) {
      const q = src[c], o = dest[c];
      if (!q || !(q.price > 0)) continue;
      if (!o || !o.date || (q.date && q.date > o.date) || (q.date === o.date && (srcAt || '') > (destAt || '') && q.price !== o.price)) { dest[c] = { ...q }; n++; }
    }
    return n;
  };
  // TIR de um ativo, a mesma conta no computador e no celular: compras e subscrições saem, vendas (líquidas de custos
  // e IR retido) e proventos pagos entram, a posição de hoje entra pelo valor de mercado; incorporação entra e sai pelo
  // valor de mercado do dia (ou pelo custo transferido, sem cotação).
  E.tirAtivo = function (code, txs, proventos, valorHoje, hist, hoje) {
    hoje ||= E.today(); hist ||= [];
    const fl = [];
    for (const t of txs) {
      if (t.code !== code) continue;
      if (t.type === 'C' || t.type === 'SUB') fl.push([t.date, -((t.v || 0) + (t.fees || 0))]);
      else if (t.type === 'V') fl.push([t.date, (t.v || 0) - (t.fees || 0) - (t.irrf || 0)]);
      else if (t.type === 'CONV_S' || t.type === 'CONV_E') { const ref = hist.filter((h) => h[0] <= t.date).pop(); const val = t._convCost != null ? t._convCost : t.v; fl.push([t.date, (t.type === 'CONV_S' ? 1 : -1) * (ref ? t.q * ref[1] : val)]); }
    }
    for (const x of proventos || []) if (x.code === code && x.status === 'pago' && x.pag && x.pag <= hoje) fl.push([x.pag, x.liq || 0]);
    if (valorHoje > 0) fl.push([hoje, valorHoje]);
    return { tir: E.xirr(fl), ganho: fl.reduce((a, x) => a + x[1], 0), fl };
  };
  E.presumePagos = function (proventos, hoje) {
    hoje ||= E.today(); let n = 0;
    for (const p of proventos || []) if (p.status !== 'pago' && p.pag && p.pag <= hoje) { p.status = 'pago'; p.presumido = true; n++; }
    return n;
  };

  // ---------- TIR (retorno ponderado pelo dinheiro): a mesma conta no computador e no celular ----------
  // Fator do CDI acumulado até a data, a partir da série diária do Banco Central ([data, taxa do dia]).
  E.fatorCDI = function (daily) {
    if (!daily || !daily.length) return null;
    const ds = [], ac = []; let a = 1; for (const [d, r] of daily) { a *= 1 + r; ds.push(d); ac.push(a); }
    return (d) => { if (d < ds[0]) return null; let lo = 0, hi = ds.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ds[m] <= d) lo = m; else hi = m - 1; } return ac[lo]; };
  };
  // TIR de um conjunto de fluxos {d, v}: desde o início (meses = 0) ou numa janela, em que o valor de mercado no
  // início da janela entra como se fosse um aporte naquela data. Compara com o mesmo dinheiro aplicado no CDI.
  E.tirJanela = function (fl, valorHoje, meses, valorInicio, cdi) {
    const hoje = E.today();
    let f = fl, ini = null;
    if (meses) {
      if (valorInicio == null) return null;
      ini = valorInicio.date;
      f = fl.filter((x) => x.d > ini);
      if (valorInicio.value > 0) f = [{ d: ini, v: -valorInicio.value }, ...f];
    }
    if (!f.length) return null;
    const pares = [...f.map((x) => [x.d, x.v]), ...(valorHoje > 0 ? [[hoje, valorHoje]] : [])];
    const tir = E.xirr(pares);
    const resultado = pares.reduce((a, x) => a + x[1], 0);
    let noCDI = null, tirCDI = null;
    if (cdi) {
      const fh = cdi(hoje); let ok = fh != null, fv = 0;
      for (const x of f) { const f0 = cdi(x.d); if (f0 == null) { ok = false; break; } fv += -x.v * fh / f0; }
      if (ok) { noCDI = fv; tirCDI = E.xirr([...f.map((x) => [x.d, x.v]), [hoje, fv]]); }
    }
    return { tir, resultado, noCDI, tirCDI, desde: ini || f[0].d };
  };
  // TIR da carteira, por categoria e por ativo.
  // Fluxos reais: compras e subscrições saem; vendas (líquidas de taxas e IRRF), resgates, amortizações e proventos
  // creditados entram; DARFs pagos saem (só na visão de todas as corretoras); o valor de hoje entra no fim.
  // o = { valorHoje: {código: valor de mercado hoje}, series: E.monthlySeries(...), cdi: E.fatorCDI(...),
  //       broker, encerradas }. Com encerradas = false, só entram os ativos em carteira hoje (e os DARFs ficam de
  // fora, porque vêm de vendas); o valor no início das janelas passa a ser o desses ativos no fim do mês.
  E.tirResumo = function (state, txs, o = {}) {
    const hoje = E.today(), b = o.broker || null, ser = o.series || [], cdi = o.cdi || null, vh = o.valorHoje || {};
    const comEnc = o.encerradas !== false, aberta = (c) => (vh[c] || 0) > 1e-9;
    const catDe = (c) => (state.assets[c] || {}).cat || 'acao';
    let fl = [];
    for (const t of txs) {
      if (b && t.broker !== b) continue;
      if (t.type === 'C' || t.type === 'SUB') fl.push({ d: t.date, v: -((t.v || 0) + (t.fees || 0)), cat: catDe(t.code), code: t.code });
      else if (t.type === 'V') fl.push({ d: t.date, v: (t.v || 0) - (t.fees || 0) - (t.irrf || 0), cat: catDe(t.code), code: t.code });
    }
    for (const x of state.proventos || []) {
      if (x.status !== 'pago' || !x.pag || x.pag > hoje || (b && x.broker !== b)) continue;
      fl.push({ d: x.pag, v: x.liq || 0, cat: catDe(x.code), code: x.code });
    }
    if (!b && comEnc) for (const [ym, d] of Object.entries((state.settings || {}).darfs || {})) if (d && d.data && d.valor > 0) fl.push({ d: d.data, v: -d.valor, cat: 'ir', ym });
    fl = fl.filter((x) => x.v && isFinite(x.v) && (comEnc || x.cat === 'ir' || aberta(x.code))).sort((a, c) => (a.d < c.d ? -1 : 1));
    const alvo = (m) => { const d = new Date(hoje + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - m); return d.toISOString().slice(0, 10); };
    // início da janela: carteira toda com todas as posições → patrimônio diário exato; nos demais casos, o último fim
    // de mês até a data (a janela fica com até um mês a mais)
    const inicio = (m, cat, code) => {
      const a = alvo(m);
      if (!cat && !code && comEnc && ser.daily && ser.daily.length && ser.daily[0][0] <= a) { const x = ser.daily.filter((y) => y[0] <= a).pop(); return { date: x[0], value: x[2] }; }
      const x = ser.filter((y) => y.date <= a).pop(); if (!x) return null;
      const ba = x.byAsset || {};
      const value = code ? ba[code] || 0
        : !comEnc ? Object.keys(ba).filter((c) => aberta(c) && (!cat || catDe(c) === cat)).reduce((s, c) => s + ba[c], 0)
        : cat ? (x.byCat || {})[cat] || 0 : x.value;
      return { date: x.date, value };
    };
    const resumo = (fc, v, cat, code) => ({ valor: v, aportes: -fc.filter((x) => x.v < 0).reduce((a, x) => a + x.v, 0), retiradas: fc.filter((x) => x.v > 0).reduce((a, x) => a + x.v, 0), t0: E.tirJanela(fc, v, 0, null, cdi), t12: E.tirJanela(fc, v, 12, inicio(12, cat, code), cdi) });
    const total = Object.values(vh).reduce((a, v) => a + (v || 0), 0);
    const tot = {}; for (const m of [0, 12, 24]) tot[m] = E.tirJanela(fl, total, m, m ? inicio(m) : null, cdi);
    const cats = {};
    for (const c of new Set(fl.filter((x) => x.cat !== 'ir').map((x) => x.cat))) {
      const fc = fl.filter((x) => x.cat === c);
      const vc = Object.keys(vh).filter((k) => catDe(k) === c).reduce((a, k) => a + vh[k], 0);
      cats[c] = resumo(fc, vc, c);
      cats[c].ativos = {};
      for (const code of new Set(fc.map((x) => x.code))) cats[c].ativos[code] = { ...resumo(fc.filter((x) => x.code === code), vh[code] || 0, c, code), aberta: aberta(code) };
    }
    const irF = fl.filter((x) => x.cat === 'ir');
    return { tot, cats, ir: -irF.reduce((a, x) => a + x.v, 0), nIR: irF.length, temCDI: !!cdi, encerradas: comEnc };
  };

  root.Engine = E;
  if (typeof module !== 'undefined') module.exports = E;
})(typeof window !== 'undefined' ? window : globalThis);
