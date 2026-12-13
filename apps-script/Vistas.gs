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

const VISTAS = { comisiones: vComisiones, comparacion: vComparacion, productores: vProductores, cuentas: vCuentas, aum: vAum,
                 roa: vRoa, comparacionRoa: vComparacionRoa, activos: vActivos, resultado: vResultado, detalle: vDetalle };