/**
 * Valtria Capital — Control de calidad de datos (para la página "Auditoría de datos").
 * Devuelve listas de errores de carga probables. Contiene Id y nombre de clientes: mismo nivel de acceso que getNuevasCuentas.
 * Severidad: 'alta' = distorsiona números del reporte, 'media' = revisar, 'baja' = informativo.
 */
function normTxt(v) { return H.s(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim(); }
function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = []; for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

/** Núcleo puro: recibe filas ya leídas. */
function calcularCalidad(clientes, aumsMes, tradesIds, periodoReporte) {
  const MAX = 100, out = {}, add = (cod, titulo, sev, fila) => { const o = out[cod] || (out[cod] = { codigo: cod, titulo: titulo, severidad: sev, cantidad: 0, filas: [] }); o.cantidad++; if (o.filas.length < MAX) o.filas.push(fila); };
  const hoy = new Date(), vistos = {}, freq = {}, ids = {};
  clientes.forEach(c => {
    const id = H.s(c.id); if (!id) return;
    ids[id] = true;
    if (vistos[id]) add('ID_REPETIDO', 'Id_cliente repetido en Clientes', 'alta', { id: id, nombre: c.nombre, productor: c.productor });
    vistos[id] = true;
    if (prodExcluido(c.productor)) {                              // DVP / INTERNOS: no se cuentan; solo se avisa si tienen fecha cargada
      if (c.fecha) add('EXCLUIDO_CON_FECHA', 'Cuenta DVP/INTERNOS con fecha cargada (¿es interna de verdad o el productor está mal?)', 'media', { id: id, nombre: c.nombre, productor: H.s(c.productor), banco: H.s(c.banco), fecha: c.fechaTxt });
      return;
    }
    const p = normTxt(c.productor), fila = { id: id, nombre: c.nombre, productor: H.s(c.productor), banco: H.s(c.banco) };
    if (p === '' || p === 'N/A' || p.charAt(0) === '#') add('SIN_PRODUCTOR', 'Cliente sin productor (queda en "(En blanco)")', 'alta', fila);
    else freq[p] = (freq[p] || 0) + 1;
    if (!c.fecha) add('SIN_FECHA', 'Cliente sin fecha de alta (se cuenta igual; no figura en "cuentas nuevas")', 'alta', fila);
    else if (c.fecha > hoy) add('FECHA_FUTURA', 'Fecha de alta en el futuro', 'media', Object.assign({ fecha: c.fechaTxt }, fila));
    const b = normTxt(c.banco);
    if (b === '') add('SIN_BANCO', 'Cliente sin banco', 'alta', fila);
    else if (b !== 'ALFA' && b.indexOf('BETA') !== 0 && b !== 'GAMMA') add('BANCO_RARO', 'Banco no reconocido (no es Alfa, Beta ni Gamma)', 'media', fila);
  });
  // posibles errores de ortografía en Productor: nombre poco frecuente muy parecido a otro mucho más frecuente
  const nombres = Object.keys(freq);
  nombres.forEach(n => nombres.forEach(m => {
    if (n !== m && freq[n] < freq[m] && n.length >= 4 && Math.abs(n.length - m.length) <= 2 && levenshtein(n, m) <= (m.length >= 8 ? 2 : 1))
      add('PRODUCTOR_PARECIDO', 'Productor parecido a otro (posible error de ortografía)', 'media', { productor: n, clientes: freq[n], parecidoA: m, clientesParecido: freq[m] });
  }));
  Object.keys(aumsMes).forEach(id => { if (aumsMes[id] > 0 && !ids[id]) add('AUM_SIN_FICHA', 'Id con AUM > 0 en el mes que no está en Clientes', 'alta', { id: id, aum: H.r2(aumsMes[id]) }); });
  Object.keys(tradesIds).forEach(id => { if (!ids[id]) add('TRADE_SIN_FICHA', 'Id con operaciones que no está en Clientes', 'media', { id: id, operaciones: tradesIds[id] }); });
  const lista = Object.keys(out).map(k => out[k]);
  const orden = { alta: 0, media: 1, baja: 2 };
  lista.sort((a, b) => orden[a.severidad] - orden[b.severidad] || b.cantidad - a.cantidad);
  return { periodoReporte: periodoReporte, ok: lista.length === 0, resumen: lista.map(x => ({ codigo: x.codigo, titulo: x.titulo, severidad: x.severidad, cantidad: x.cantidad })), detalle: lista };
}

/** API: lee el Sheet y arma el control de calidad del período de reporte. */
function getControlCalidad(periodoReporte, k) {
  verificarAcceso(k);
  const M = validarPeriodo(periodoReporte); if (!M) throw new Error('Período inválido');
  const ss = abrirSheet(), tz = ss.getSpreadsheetTimeZone();
  const C = leerHoja(ss, 'Clientes', ['Id_cliente', 'Nombre', 'Productor', 'Banco', 'Fecha']);
  const clientes = C.rows.map(r => { const f = r[C.idx.Fecha]; return { id: r[C.idx.Id_cliente], nombre: H.s(r[C.idx.Nombre]), productor: r[C.idx.Productor], banco: r[C.idx.Banco],
    fecha: f instanceof Date ? f : null, fechaTxt: f instanceof Date ? Utilities.formatDate(f, tz, 'yyyy-MM-dd') : '' }; });
  const U = leerHoja(ss, 'Aums', ['Id_cliente', 'Valor', 'Fecha']), aums = {};
  U.rows.forEach(r => { const f = r[U.idx.Fecha]; if (f instanceof Date && Utilities.formatDate(f, tz, 'yyyy-MM') === M) acum(aums, H.s(r[U.idx.Id_cliente]), H.num(r[U.idx.Valor])); });
  const T = leerHoja(ss, 'Trades', ['Id_cliente', 'Periodo']), tr = {}, desde = H.addM(M, -13);
  T.rows.forEach(r => { const f = r[T.idx.Periodo]; if (f instanceof Date && Utilities.formatDate(f, tz, 'yyyy-MM') >= desde) { const id = H.s(r[T.idx.Id_cliente]); if (id) acum(tr, id, 1); } });
  return calcularCalidad(clientes, aums, tr, M);
}

/** Muestra en el registro el detalle del control de calidad (hasta 15 filas por hallazgo) del período por defecto. */
function verCalidad() {
  const est = estadoPeriodos(obtenerCubo(false)), q = getControlCalidad(est.defaultReporte);
  q.detalle.forEach(d => {
    Logger.log('[' + d.severidad + '] ' + d.codigo + ' (' + d.cantidad + ') ' + d.titulo);
    d.filas.slice(0, 15).forEach(f => Logger.log('    ' + JSON.stringify(f)));
  });
}

/** Diagnóstico: por qué un período aparece o no en el desplegable. Ejecutar verPeriodo() (o verPeriodo('2026-11')) y mirar el registro. */
function verPeriodo(m) {
  m = validarPeriodo(m) || '2026-11';
  const ss = abrirSheet(), cubo = construirCubo(ss), pub = leerPublicado(ss), minM = H.addM(CFG.HIST_PESADO_DESDE, 13), ant = H.addM(m, -1);
  const c = [
    ['Período publicado en Config (celda B de la fila "Período publicado")', pub || '(vacío)', !pub || m <= pub],
    ['Período dentro del rango mínimo (≥ ' + minM + ')', m, m >= minM],
    ['Gastos de ' + m, cubo.gastos[m] ? 'sí' : 'NO HAY', !!cubo.gastos[m]],
    ['Aums de ' + m + ' (total > 0)', cubo.aum[m] || 0, (cubo.aum[m] || 0) > 0],
    ['Activos de ' + m, cubo.activos[m] ? 'sí' : 'NO HAY', !!cubo.activos[m]],
    ['Facturación de ' + ant + ' (mes anterior)', cubo.fact[ant] ? 'sí' : 'NO HAY', !!cubo.fact[ant]]
  ];
  c.forEach(x => Logger.log((x[2] ? '✓ ' : '✗ ') + x[0] + ': ' + x[1]));
  const est = estadoPeriodos(cubo);
  Logger.log((est.visibles.indexOf(m) >= 0 ? '✓ ' + m + ' SÍ aparece' : '✗ ' + m + ' NO aparece') + '. Períodos visibles: ' + est.visibles.slice(-4).join(', ') + ' | Candidatos: ' + est.candidatos.slice(-4).join(', '));
}