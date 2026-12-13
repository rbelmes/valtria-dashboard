/**
 * Valtria Capital — Vistas (funciones puras sobre el cubo; una por página del reporte).
 * Porcentajes devueltos en puntos porcentuales (0.078 = 0,078 %).
 */

// ---------- helpers de datos ----------
const sumar = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
function totalCom(cubo, p) { const c = cubo.com[p]; return c ? (c.ALFA || 0) + (c.BETA || 0) : 0; }
function aumMes(cubo, m) { return cubo.aum[m] || 0; }
/** AUM totales Alfa + Beta (excluye otros bancos e Ids sin ficha en Clientes). */
function aumPS(cubo, m) { const b = cubo.aumBanco[m] || {}; return (b.ALFA || 0) + (b.BETA || 0); }
function factTotal(cubo, p) { const f = cubo.fact[p]; return f ? Object.keys(f).reduce((a, k) => a + f[k], 0) : 0; }
function gastosTot(cubo, m) { return sumar(cubo.gastos[m] || [], g => g[3]); }
function pagoGastos(cubo, m) { return sumar(cubo.gastos[m] || [], g => /^pago a productores/i.test(g[1]) ? g[3] : 0); }
function costosBancos(cubo, m) {
  // Regla: Concepto = "Costo Beta" / "Costo Alfa" (igualdad exacta). Con sufijo ("Costo Alfa sep") no coincide.
  return sumar(cubo.gastos[m] || [], g => {
    const c = g[1].toLowerCase();
    const ok = CFG.COSTOS_BANCOS_MODO === 'exacto' ? (c === 'costo beta' || c === 'costo alfa') : g[2] === 'Costos operativos';
    return ok ? g[3] : 0;
  });
}
function roaBruta(cubo, p) { const a = aumMes(cubo, p); return a > 0 ? totalCom(cubo, p) / a * 100 : null; }
function roaNeto(cubo, p) {
  const a = aumMes(cubo, p); if (!(a > 0)) return null;
  return (factTotal(cubo, p) - (cubo.netoProd[p] || 0) - costosBancos(cubo, H.addM(p, 1))) / a * 100;
}
function sumaNoNula(arr) { return arr.reduce((a, x) => a + (x === null ? 0 : x), 0); }
function ventanaCom(prm) {
  const hasta = prm.hasta || H.addM(prm.periodoReporte, -1);
  return { desde: prm.desde || H.addM(hasta, -(CFG.VENTANA_COM_MESES - 1)), hasta: hasta };
}
function ventanaYtd(prm) { return { desde: prm.desde || prm.periodoReporte.slice(0, 4) + '-01', hasta: prm.hasta || prm.periodoReporte }; }
function esExcluido(k) { return CFG.EXCLUIR_PRODUCTORES.indexOf(k) >= 0; }
function ordenDesc(arr, f) { return arr.sort((a, b) => f(b) - f(a)); }

// ---------- 1. Comisiones Brutas (período comisionado) ----------
function vComisiones(cubo, prm) {
  const p = prm.periodo || H.addM(prm.periodoReporte, -1);
  const c = cubo.com[p] || {}, P = c.ALFA || 0, S = c.BETA || 0, total = P + S;
  const cp = cubo.comProd[p] || {};
  const productores = ordenDesc(Object.keys(cp).filter(k => !esExcluido(prodKey(k))).map(k => {
    const a = cp[k].ALFA || 0, b = cp[k].BETA || 0;
    return { productor: k, ALFA: a, BETA: b, total: a + b };
  }).filter(o => o.total !== 0), o => o.total);
  return {
    periodo: p, total: total, ALFA: P, BETA: S,
    pctAlfa: total ? P / total * 100 : null, pctBeta: total ? S / total * 100 : null,
    productores: productores,
    rankAlfa: ordenDesc(productores.filter(o => o.ALFA > 0).slice(), o => o.ALFA),
    rankBeta: ordenDesc(productores.filter(o => o.BETA > 0).slice(), o => o.BETA)
  };
}

// ---------- 2. Comparación interanual de comisiones ----------
function vComparacion(cubo, prm) {
  const w = ventanaCom(prm);
  const fila = m => { const c = cubo.com[m] || {}; return { total: (c.ALFA || 0) + (c.BETA || 0), ALFA: c.ALFA || 0, BETA: c.BETA || 0 }; };
  const meses = H.rango(w.desde, w.hasta).map(m => ({ mes: m, actual: fila(m), anterior: fila(H.addM(m, -12)) }));
  return { desde: w.desde, hasta: w.hasta, meses: meses,
           kpiActual: sumar(meses, x => x.actual.total), kpiAnterior: sumar(meses, x => x.anterior.total) };
}

// ---------- 3. Productores (atribución por Clientes.Productor) ----------
function vProductores(cubo, prm) {
  const w = ventanaCom(prm), M = prm.periodoReporte, agg = {};
  H.rango(w.desde, w.hasta).forEach(m => {
    const mm = cubo.prodCli[m]; if (!mm) return;
    const aumT = aumMes(cubo, m);
    Object.keys(mm).forEach(k => {
      const a = mm[k], g = a[2] - a[3], gRoa = a[0] + a[1] - a[3];   // gRoa = ganancia Empresa ponderada: Comision (todos los bancos) - Costo Bruto
      const o = agg[k] || (agg[k] = { sin: 0, mesa: 0, ganancia: 0, ops: 0, roaEmp: 0, roaEmpPS: 0 });
      o.sin += a[0]; o.mesa += a[1]; o.ganancia += g; o.ops += a[4];
      if (aumT > 0) { o.roaEmp += gRoa / aumT * 100; o.roaEmpPS += g / aumT * 100; }   // ÷ AUM total del mes (ALL(Aums)), sin filtrar por productor
    });
  });
  const aumM = cubo.aumProd[M] || {};
  const keys = Object.keys(agg).filter(k => !esExcluido(k));
  const filas = ordenDesc(keys.map(k => ({
    productor: k, comiBrutaProductor: agg[k].sin, comiBrutaMesa: agg[k].mesa, ganancia: agg[k].ganancia,
    ops: agg[k].ops, aumUltimoMes: aumM[k] || 0, roaAcumEmp: agg[k].roaEmp, roaAcumEmpPS: agg[k].roaEmpPS
  })), o => o.comiBrutaProductor);
  const rankingAum = ordenDesc(Object.keys(aumM).filter(k => !esExcluido(k) && aumM[k] !== 0).map(k => ({ productor: k, aum: aumM[k] })), o => o.aum);
  const rankingGanancia = ordenDesc(filas.slice(), o => o.ganancia).map(o => ({ productor: o.productor, ganancia: o.ganancia, ops: o.ops }));
  const tot = Object.keys(agg).reduce((t, k) => ({ sin: t.sin + agg[k].sin, mesa: t.mesa + agg[k].mesa }), { sin: 0, mesa: 0 });
  return { desde: w.desde, hasta: w.hasta, periodoReporte: M, filas: filas, rankingAum: rankingAum, rankingGanancia: rankingGanancia,
           totalSinMesa: tot.sin, totalMesa: tot.mesa };
}

// ---------- 4. Cuentas (período reporte) ----------
function vCuentas(cubo, prm) {
  const M = prm.periodoReporte, ca = cubo.ctasAum[M] || {};
  const nu = cubo.nuevas[M] || {};
  const cantCuentas = sumar(Object.keys(cubo.ctasTot).filter(k => k <= M || k === 'sinFecha'), k => cubo.ctasTot[k]);
  const top10 = ordenDesc(Object.keys(cubo.ctasAumProd[M] || {}).filter(k => !esExcluido(k)).map(k => ({ productor: k, cuentas: cubo.ctasAumProd[M][k] })), o => o.cuentas).slice(0, 10);
  const nuevasPorProductor = ordenDesc(Object.keys(nu).filter(k => k !== 'total').map(k => ({ productor: k, cuentas: nu[k] })), o => o.cuentas);
  const meses = Object.keys(cubo.ctasAum).filter(m => m <= M).sort();
  const evolucion = meses.map(m => ({ mes: m, ALFA: cubo.ctasAum[m].ALFA || 0, BETA: cubo.ctasAum[m].BETA || 0,
                                       nuevas: (cubo.nuevas[m] || {}).total || 0 }));
  return { periodoReporte: M, cuentasConAum: ca.total || 0, cuentasAlfa: ca.ALFA || 0, cuentasBeta: ca.BETA || 0,
           cantCuentas: cantCuentas, nuevasMes: nu.total || 0,
           nuevasPorProductor: nuevasPorProductor, top10: top10, evolucion: evolucion };
}

// ---------- 5. AUM (período reporte) ----------
function vAum(cubo, prm) {
  const M = prm.periodoReporte, b = cubo.aumBanco[M] || {}, P = b.ALFA || 0, S = b.BETA || 0;
  const meses = Object.keys(cubo.aum).filter(m => m <= M).sort();
  const evolucion = meses.map(m => { const x = cubo.aumBanco[m] || {}; return { mes: m, ALFA: x.ALFA || 0, BETA: x.BETA || 0, total: cubo.aum[m] || 0 }; });
  const aumM = cubo.aumProd[M] || {};
  return { periodoReporte: M, total: aumMes(cubo, M), ALFA: P, BETA: S, OTROS: b.OTROS || 0,
           pctAlfa: (P + S) ? P / (P + S) * 100 : null, pctBeta: (P + S) ? S / (P + S) * 100 : null,
           evolucion: evolucion,
           porProductor: ordenDesc(Object.keys(aumM).filter(k => !esExcluido(k) && aumM[k] > 0).map(k => ({ productor: k, aum: aumM[k] })), o => o.aum) };
}

// ---------- 6. ROA (período comisionado) ----------
function vRoa(cubo, prm) {
  const w = ventanaCom(prm);
  const meses = H.rango(w.desde, w.hasta).map(m => ({ mes: m, roaBruta: roaBruta(cubo, m), roaNeto: roaNeto(cubo, m) }));
  return { desde: w.desde, hasta: w.hasta, meses: meses, cantMeses: meses.length,
           acumBruta: sumaNoNula(meses.map(x => x.roaBruta)), acumNeto: sumaNoNula(meses.map(x => x.roaNeto)) };
}

// ---------- 7. Comparación ROA ----------
function vComparacionRoa(cubo, prm) {
  const w = ventanaCom(prm);
  const meses = H.rango(w.desde, w.hasta).map(m => {
    const a = H.addM(m, -12);
    return { mes: m, actualBruta: roaBruta(cubo, m), anteriorBruta: roaBruta(cubo, a), actualNeto: roaNeto(cubo, m), anteriorNeto: roaNeto(cubo, a) };
  });
  const s = f => sumaNoNula(meses.map(f));
  const aB = s(x => x.actualBruta), pB = s(x => x.anteriorBruta), aN = s(x => x.actualNeto), pN = s(x => x.anteriorNeto);
  return { desde: w.desde, hasta: w.hasta, meses: meses, acumActualBruta: aB, acumAnteriorBruta: pB, ratioBruta: pB > 0 ? aB / pB * 100 : null,
           acumActualNeto: aN, acumAnteriorNeto: pN, ratioNeto: pN > 0 ? aN / pN * 100 : null };
}

// ---------- 8. Activos (período reporte) ----------
function vActivos(cubo, prm) {
  const M = prm.periodoReporte, A = H.addM(M, -1);
  const a = cubo.activos[M] || { tipo: {}, familia: {}, tbill: 0 }, b = cubo.activos[A] || { tipo: {} };
  const idx = { cusip: 1, isin: 2, desc: 3 }[CFG.ACTIVO_DISTINTO] || 1;
  const total = sumar(Object.keys(a.tipo), k => a.tipo[k][0]), totalAnt = sumar(Object.keys(b.tipo), k => b.tipo[k][0]);
  const filas = ordenDesc(Object.keys(a.tipo).map(k => {
    const t = a.tipo[k][0], ant = b.tipo[k] ? b.tipo[k][0] : 0, n = a.tipo[k][idx];
    return { tipo: k, pctAum: total ? t / total * 100 : null, total: t, mesAnterior: ant,
             variacionPct: ant ? (t / ant - 1) * 100 : null, cantActivos: n, promedioPorActivo: n ? t / n : null };
  }), o => o.total);
  const nTot = sumar(filas, o => o.cantActivos || 0);
  const mf = a.tipo['Mfunds Open-end'] ? a.tipo['Mfunds Open-end'][0] : 0;
  const familias = ordenDesc(Object.keys(a.familia).map(k => ({ familia: k, valor: a.familia[k], pct: mf ? a.familia[k] / mf * 100 : null })), o => o.valor);
  return { periodoReporte: M, total: total, totalMesAnterior: totalAnt, variacionPct: totalAnt ? (total / totalAnt - 1) * 100 : null,
           promedioPorActivoTotal: nTot ? total / nTot : null, filas: filas,
           cash: a.tipo['Cash'] ? a.tipo['Cash'][0] : 0, tbills: a.tbill || 0, familias: familias };
}

// ---------- 9. Resultado Mensual (período reporte) ----------
function vResultado(cubo, prm) {
  const M = prm.periodoReporte, pCom = H.addM(M, -1), w = ventanaYtd(prm);
  const ingresos = factTotal(cubo, pCom), egresos = gastosTot(cubo, M);
  const f = cubo.fact[pCom] || {};
  const beta = f.BETA || 0;   // regla de negocio: todo lo que no es Beta (incl. FONDO PROPIO) se asigna a Alfa
  const rows = cubo.gastos[M] || [], tipos = [];
  ['Fijo', 'Eventual'].concat(rows.map(g => g[0]).filter((t, i, s) => ['Fijo', 'Eventual'].indexOf(t) < 0 && s.indexOf(t) === i)).forEach(t => {
    const items = ordenDesc(rows.filter(g => g[0] === t).map(g => ({ concepto: g[1], categoria: g[2], valor: g[3] })), o => o.valor);
    if (items.length) tipos.push({ tipo: t, items: items, total: sumar(items, o => o.valor) });
  });
  let ac = 0;
  const serie = H.rango(w.desde, w.hasta).filter(m => cubo.gastos[m] && cubo.fact[H.addM(m, -1)]).map(m => {
    const r = factTotal(cubo, H.addM(m, -1)) - gastosTot(cubo, m); ac += r; return { mes: m, resultado: r, acumulado: ac };
  });
  return { periodoReporte: M, periodoComisionado: pCom, ingresos: ingresos, egresos: egresos, resultado: ingresos - egresos,
           facturacion: { ALFA: ingresos - beta, BETA: beta }, gastos: tipos, desde: w.desde, hasta: w.hasta,
           serie: serie, resultadoAcumulado: ac };
}

// ---------- 10. Detalle de resultados YTD (período reporte) ----------
function vDetalle(cubo, prm) {
  const w = ventanaYtd(prm);
  const meses = H.rango(w.desde, w.hasta).filter(m => cubo.gastos[m] && cubo.fact[H.addM(m, -1)]);
  const serie = meses.map(m => {
    const ing = factTotal(cubo, H.addM(m, -1)) - pagoGastos(cubo, m), gas = -(gastosTot(cubo, m) - pagoGastos(cubo, m));
    return { mes: m, ingresosNetos: ing, gastosNetos: gas, resultado: ing + gas };
  });
  const n = serie.length || 1;
  // Promedio mensual de AUM (Alfa + Beta): suma del AUM de los meses del filtro desplazados -1 mes ÷ cantidad de meses del filtro
  const mesesYtd = H.rango(w.desde, w.hasta);
  const promAum = mesesYtd.length ? sumar(mesesYtd, m => aumPS(cubo, H.addM(m, -1))) / mesesYtd.length : null;
  return { desde: w.desde, hasta: w.hasta, serie: serie,
           promIngresosNetos: sumar(serie, x => x.ingresosNetos) / n, promGastosNetos: sumar(serie, x => x.gastosNetos) / n,
           resultadoAcumulado: sumar(serie, x => x.resultado), promResultado: sumar(serie, x => x.resultado) / n,
           promAum: promAum,
           roaNetoAcum: sumaNoNula(meses.map(m => roaNeto(cubo, H.addM(m, -1)))) };
}

// ---------- 11. Recomendaciones (período reporte): reglas deterministas sobre el cubo, umbrales en CFG.RECO ----------
const MESES_TXT = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Formato es-ES para los textos de las recomendaciones (el frontend formatea el resto). */
const fx = {
  n: (v, d) => { const t = Math.abs(v).toFixed(d || 0).split('.'); t[0] = t[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.'); return (v < 0 ? '−' : '') + t.join(','); },
  pct: (v, d) => fx.n(v, d === undefined ? 1 : d) + ' %',
  eur: v => Math.abs(v) >= 1e6 ? fx.n(v / 1e6, 2) + ' M€' : Math.abs(v) >= 1e3 ? fx.n(v / 1e3, 1) + ' mil €' : fx.n(v, 0) + ' €',
  mes: ym => MESES_TXT[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4)
};
const varPct = (a, b) => (b ? (a / b - 1) * 100 : null);
const media = arr => { const v = arr.filter(x => x !== null && isFinite(x)); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
const semaforo = (v, verde, ambar, mayorEsMejor) => v === null ? 'gris' : mayorEsMejor === false ? (v <= verde ? 'verde' : v <= ambar ? 'ambar' : 'rojo') : (v >= verde ? 'verde' : v >= ambar ? 'ambar' : 'rojo');

function vRecomendaciones(cubo, prm) {
  const R = CFG.RECO, M = prm.periodoReporte, Mant = H.addM(M, -1), p = H.addM(M, -1), pAnt = H.addM(p, -1);
  const ultimos = (hasta, n) => H.rango(H.addM(hasta, -(n - 1)), hasta);
  const alertas = [], add = (nivel, area, titulo, detalle, accion) => alertas.push({ nivel: nivel, area: area, titulo: titulo, detalle: detalle, accion: accion });

  // ---- datos base
  const aumM = aumMes(cubo, M), aumAnt = aumMes(cubo, Mant), aumYoY = aumMes(cubo, H.addM(M, -12));
  const comP = totalCom(cubo, p), comAnt = totalCom(cubo, pAnt);
  const roaB = roaBruta(cubo, p), roaN = roaNeto(cubo, p);
  const roaBMed = media(ultimos(pAnt, 12).map(m => roaBruta(cubo, m))), roaNMed = media(ultimos(pAnt, 12).map(m => roaNeto(cubo, m)));
  const gasM = gastosTot(cubo, M), gasMed = media(ultimos(Mant, 6).filter(m => cubo.gastos[m]).map(m => gastosTot(cubo, m)));
  const res = vResultado(cubo, { periodoReporte: M }), cmpRoa = vComparacionRoa(cubo, { periodoReporte: M });
  const ingYtd = sumar(res.serie, x => factTotal(cubo, H.addM(x.mes, -1))), margen = ingYtd ? res.resultadoAcumulado / ingYtd * 100 : null;
  const nuevasM = (cubo.nuevas[M] || {}).total || 0, nuevasMed = media(ultimos(Mant, 12).map(m => (cubo.nuevas[m] || {}).total || 0));
  const w = ventanaCom(prm), mesesW = H.rango(w.desde, w.hasta);

  // ---- 1. Concentración
  const cta = cubo.ctaAum[M] || {}, ids = Object.keys(cta).sort((a, b) => cta[b] - cta[a]);
  const totCta = ids.reduce((a, id) => a + cta[id], 0);
  const top = ids.slice(0, R.TOP_CUENTAS).map(id => ({ id: id, productor: cubo.ctaProd[id] || CFG.BLANCO, aum: cta[id], pct: totCta ? cta[id] / totCta * 100 : null }));
  const pctTop = totCta ? sumar(top, x => x.aum) / totCta * 100 : null, pctTop1 = top.length ? top[0].pct : null;
  const ap = cubo.aumProd[M] || {}, prods = Object.keys(ap).filter(k => !esExcluido(k) && ap[k] > 0);
  const totProd = prods.reduce((a, k) => a + ap[k], 0);
  const prodTop = prods.sort((a, b) => ap[b] - ap[a])[0];
  const pctProdTop = totProd && prodTop ? ap[prodTop] / totProd * 100 : null;
  const concentracion = { cuentas: ids.length, totalAum: totCta, topN: R.TOP_CUENTAS, pctTop: pctTop, pctTop1: pctTop1, top: top,
    productorTop: prodTop || null, pctProductorTop: pctProdTop, estado: semaforo(pctTop, R.CONC_TOP_AMBAR, R.CONC_TOP_ROJO, false) };

  // ---- 2. Productores: rendimiento de su cartera = comisión 12 m de sus clientes ÷ AUM del productor en M
  const agg = {};
  mesesW.forEach(m => { const mm = cubo.prodCli[m] || {}; Object.keys(mm).forEach(k => { const a = mm[k], o = agg[k] || (agg[k] = { com: 0, ops: 0 }); o.com += a[0] + a[1]; o.ops += a[4]; }); });
  const cand = Object.keys(agg).filter(k => !esExcluido(k) && k !== CFG.MESA && (ap[k] || 0) > 0 && totProd && ap[k] / totProd * 100 >= R.PROD_AUM_MIN_PCT)
    .map(k => ({ productor: k, comision: agg[k].com, ops: agg[k].ops, aum: ap[k], rendimiento: agg[k].com / ap[k] * 100 }));
  const mu = media(cand.map(x => x.rendimiento));
  const sd = cand.length > 1 ? Math.sqrt(cand.reduce((a, x) => a + Math.pow(x.rendimiento - mu, 2), 0) / cand.length) : 0;
  cand.forEach(x => { x.z = sd ? (x.rendimiento - mu) / sd : 0; x.grupo = x.z >= R.Z_PRODUCTOR ? 'arriba' : x.z <= -R.Z_PRODUCTOR ? 'abajo' : 'media'; });
  cand.sort((a, b) => b.rendimiento - a.rendimiento);
  const productores = { desde: w.desde, hasta: w.hasta, media: mu, desvio: sd, z: R.Z_PRODUCTOR, todos: cand,
    arriba: cand.filter(x => x.grupo === 'arriba'), abajo: cand.filter(x => x.grupo === 'abajo'),
    excluidos: Object.keys(agg).filter(k => !esExcluido(k) && cand.every(x => x.productor !== k)) };

  // ---- 3. Oportunidades: cuentas grandes con poca operativa en la ventana de 12 meses
  const roaAnual = sumaNoNula(mesesW.map(m => roaBruta(cubo, m)));   // ROA bruta acumulada 12 m de toda la cartera (% anual)
  const ops12 = id => mesesW.reduce((a, m) => a + ((cubo.ctaOps[m] || {})[id] || 0), 0);
  const opAll = ids.filter(id => cta[id] >= R.OPORT_AUM_MIN).map(id => ({ id: id, productor: cubo.ctaProd[id] || CFG.BLANCO, aum: cta[id], ops: ops12(id) }))
    .filter(x => x.ops <= R.OPORT_MAX_OPS && !esExcluido(x.productor));
  opAll.forEach(x => { x.potencial = x.aum * roaAnual / 100; });
  const oportunidades = { aumMin: R.OPORT_AUM_MIN, maxOps: R.OPORT_MAX_OPS, roaAnual: roaAnual, cantidad: opAll.length,
    aumTotal: sumar(opAll, x => x.aum), potencialTotal: sumar(opAll, x => x.potencial), filas: opAll.slice(0, R.OPORT_MAX_FILAS), sinOperar: opAll.filter(x => x.ops === 0).length };

  // ---- 4. Alertas
  const vAum = varPct(aumM, aumAnt);
  if (vAum !== null && Math.abs(vAum) >= R.VAR_AUM_PCT)
    vAum < 0 ? add('alta', 'AUM', 'El AUM cayó ' + fx.pct(-vAum) + ' en ' + fx.mes(M), 'Pasó de ' + fx.eur(aumAnt) + ' a ' + fx.eur(aumM) + '.', 'Identificar las cuentas con mayor retiro y contactar a sus productores esta semana.')
             : add('info', 'AUM', 'El AUM creció ' + fx.pct(vAum) + ' en ' + fx.mes(M), 'Pasó de ' + fx.eur(aumAnt) + ' a ' + fx.eur(aumM) + '.', 'Proponer la inversión del efectivo nuevo antes de que quede ocioso.');
  const vCom = varPct(comP, comAnt);
  if (vCom !== null && Math.abs(vCom) >= R.VAR_COM_PCT)
    vCom < 0 ? add('media', 'Comisiones', 'La comisión bruta bajó ' + fx.pct(-vCom) + ' en ' + fx.mes(p), fx.eur(comAnt) + ' → ' + fx.eur(comP) + '.', 'Revisar en Productores quién bajó su actividad y activar las cuentas de Oportunidades.')
             : add('info', 'Comisiones', 'La comisión bruta subió ' + fx.pct(vCom) + ' en ' + fx.mes(p), fx.eur(comAnt) + ' → ' + fx.eur(comP) + '.', 'Identificar qué productores impulsaron la suba y replicar la acción comercial.');
  [['ROA bruta', roaB, roaBMed], ['ROA neta', roaN, roaNMed]].forEach(([nom, v, med]) => {
    const d = v !== null && med ? varPct(v, med) : null;
    if (d === null || Math.abs(d) < R.DESVIO_ROA_PCT) return;
    d < 0 ? add('media', 'ROA', nom + ' de ' + fx.mes(p) + ' ' + fx.pct(-d) + ' por debajo de su media de 12 meses', fx.pct(v, 3) + ' frente a ' + fx.pct(med, 3) + '.', nom === 'ROA neta' ? 'Revisar costos de bancos y pagos a productores del período: el margen por euro gestionado se achicó.' : 'La cartera rinde menos por euro: revisar la mezcla de productos y la frecuencia de operaciones.')
          : add('info', 'ROA', nom + ' de ' + fx.mes(p) + ' ' + fx.pct(d) + ' por encima de su media de 12 meses', fx.pct(v, 3) + ' frente a ' + fx.pct(med, 3) + '.', 'Ver qué la impulsó y si es repetible o puntual.');
  });
  const vGas = gasMed ? varPct(gasM, gasMed) : null;
  if (vGas !== null && vGas >= R.GASTOS_ALERTA_PCT) {
    const ev = (cubo.gastos[M] || []).filter(g => g[0] !== 'Fijo').sort((a, b) => b[3] - a[3])[0];
    add('media', 'Gastos', 'Los gastos de ' + fx.mes(M) + ' superan en ' + fx.pct(vGas) + ' su media de 6 meses', fx.eur(gasM) + ' frente a ' + fx.eur(gasMed) + (ev ? '. Mayor gasto eventual: ' + ev[1] + ' (' + fx.eur(ev[3]) + ').' : '.'), 'Confirmar si es un gasto puntual o recurrente y ajustar el presupuesto.');
  }
  if (res.resultado < 0) add('alta', 'Resultado', 'Resultado mensual negativo en ' + fx.mes(M) + ': ' + fx.eur(res.resultado), 'Ingresos ' + fx.eur(res.ingresos) + ' y egresos ' + fx.eur(res.egresos) + '.', 'Revisar gastos eventuales en Resultado y la facturación del mes comisionado.');
  if (pctTop1 !== null && pctTop1 >= R.CONC_CUENTA_MAX) add('media', 'Concentración', 'Una sola cuenta concentra el ' + fx.pct(pctTop1) + ' del AUM', 'Cuenta ' + top[0].id + ' (' + top[0].productor + ').', 'Asignar seguimiento senior a la cuenta y diversificar la captación.');
  if (pctProdTop !== null && pctProdTop >= R.CONC_PRODUCTOR_MAX) add('media', 'Concentración', prodTop + ' gestiona el ' + fx.pct(pctProdTop) + ' del AUM', 'Dependencia alta de un solo productor.', 'Definir un productor de respaldo para su cartera y documentar la relación con sus clientes principales.');
  if (oportunidades.cantidad) add('info', 'Oportunidades', oportunidades.cantidad + ' cuentas de ' + fx.n(R.OPORT_AUM_MIN) + ' €' + ' o más con ' + R.OPORT_MAX_OPS + ' operaciones o menos en 12 meses', 'Suman ' + fx.eur(oportunidades.aumTotal) + ' de AUM; potencial estimado ' + fx.eur(oportunidades.potencialTotal) + ' al año.', 'Armar un plan de contacto con sus productores (tabla Oportunidades).');
  productores.abajo.forEach(x => add('media', 'Productores', x.productor + ': rendimiento de cartera muy por debajo de la media', fx.pct(x.rendimiento, 2) + ' anual frente a ' + fx.pct(mu, 2) + ' de media.', 'Revisar su cartera y la frecuencia de contacto; acompañar con la mesa.'));
  const orden = { alta: 0, media: 1, info: 2 };
  alertas.sort((a, b) => orden[a.nivel] - orden[b.nivel]);

  // ---- 5. Semáforo de KPI
  const k = [];
  const kpi = (nombre, valor, tipo, estado, regla, acciones) => k.push({ kpi: nombre, valor: valor, tipo: tipo, estado: estado, regla: regla, accion: acciones[estado] || '' });
  const crec = varPct(aumM, aumYoY);
  kpi('Crecimiento AUM interanual', crec, 'pct', semaforo(crec, R.CREC_AUM_VERDE, 0), 'Verde ≥ ' + R.CREC_AUM_VERDE + ' % · ámbar ≥ 0 %',
    { verde: 'Mantener la captación y cuidar la retención.', ambar: 'Crecimiento bajo: reforzar captación de cuentas nuevas.', rojo: 'La cartera se achica: plan de retención y análisis de bajas.' });
  kpi('ROA bruta 12 m vs. año anterior', cmpRoa.ratioBruta, 'pct', semaforo(cmpRoa.ratioBruta, 100, R.ROA_RATIO_AMBAR), 'Verde ≥ 100 % · ámbar ≥ ' + R.ROA_RATIO_AMBAR + ' %',
    { verde: 'La cartera rinde más que hace un año.', ambar: 'Rendimiento estable a la baja: revisar mezcla de productos.', rojo: 'Rinde bastante menos que hace un año: revisar tarifas y actividad.' });
  kpi('ROA neta 12 m vs. año anterior', cmpRoa.ratioNeto, 'pct', semaforo(cmpRoa.ratioNeto, 100, R.ROA_RATIO_AMBAR), 'Verde ≥ 100 % · ámbar ≥ ' + R.ROA_RATIO_AMBAR + ' %',
    { verde: 'El margen por euro gestionado mejora.', ambar: 'Margen algo menor: vigilar costos de bancos y payouts.', rojo: 'Margen en caída: renegociar costos y revisar payouts.' });
  kpi('Margen YTD (resultado ÷ ingresos)', margen, 'pct', semaforo(margen, R.MARGEN_VERDE, R.MARGEN_AMBAR), 'Verde ≥ ' + R.MARGEN_VERDE + ' % · ámbar ≥ ' + R.MARGEN_AMBAR + ' %',
    { verde: 'Rentabilidad sana en el año.', ambar: 'Margen ajustado: priorizar gastos y foco en cuentas rentables.', rojo: 'El año no cubre costos: plan de ajuste de gastos.' });
  kpi('Resultado del mes', res.resultado, 'eur', res.resultado > 0 ? 'verde' : 'rojo', 'Verde > 0 €',
    { verde: 'Mes con ganancia.', rojo: 'Mes con pérdida: ver Alertas y la tabla de gastos.' });
  kpi('Concentración top ' + R.TOP_CUENTAS + ' cuentas', pctTop, 'pct', concentracion.estado, 'Verde < ' + R.CONC_TOP_AMBAR + ' % · ámbar < ' + R.CONC_TOP_ROJO + ' %',
    { verde: 'Cartera bien diversificada.', ambar: 'Dependencia moderada de pocas cuentas: seguimiento cercano.', rojo: 'Alta dependencia: diversificar la captación.' });
  const rNuevas = nuevasMed ? nuevasM / nuevasMed * 100 : null;
  kpi('Cuentas nuevas vs. media 12 m', rNuevas, 'pct', semaforo(rNuevas, 100, R.NUEVAS_AMBAR), 'Verde ≥ 100 % · ámbar ≥ ' + R.NUEVAS_AMBAR + ' %',
    { verde: 'Captación al ritmo habitual o mejor.', ambar: 'Captación algo floja este mes.', rojo: 'Captación baja: activar campañas y referidos.' });
  kpi('Gastos vs. media 6 m', vGas, 'pct', semaforo(vGas, 5, R.GASTOS_ALERTA_PCT, false), 'Verde ≤ +5 % · ámbar ≤ +' + R.GASTOS_ALERTA_PCT + ' %',
    { verde: 'Gastos bajo control.', ambar: 'Gastos algo por encima de lo habitual.', rojo: 'Gastos muy por encima de lo habitual: revisar eventuales.' });

  return { periodoReporte: M, periodoComisionado: p, desde: w.desde, hasta: w.hasta,
    semaforo: k, alertas: alertas, concentracion: concentracion, productores: productores, oportunidades: oportunidades, umbrales: R };
}

const VISTAS = { comisiones: vComisiones, comparacion: vComparacion, productores: vProductores, cuentas: vCuentas, aum: vAum,
                 roa: vRoa, comparacionRoa: vComparacionRoa, activos: vActivos, resultado: vResultado, detalle: vDetalle,
                 recomendaciones: vRecomendaciones };