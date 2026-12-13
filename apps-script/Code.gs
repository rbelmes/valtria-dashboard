/**
 * Valtria Capital — Backend del tablero gerencial (Google Apps Script, SOLO LECTURA).
 * Reglas de negocio y decisiones: ver CLAUDE.md.
 * Configuración sin tocar el código: Configuración del proyecto > Propiedades del script
 *   SHEET_ID      (obligatoria) ID del Sheet madre
 *   CLAVE_ACCESO  (opcional)    código de la portada; mín. 6 letras/números
 */

// ===================== CONFIGURACIÓN =====================
function propiedad(nombre) {
  try { return String(PropertiesService.getScriptProperties().getProperty(nombre) || '').trim(); } catch (e) { return ''; }
}
function abrirSheet() {
  const id = propiedad('SHEET_ID');
  if (!id) throw new Error('Falta la propiedad del script SHEET_ID (Configuración del proyecto > Propiedades del script).');
  return SpreadsheetApp.openById(id);
}

const CFG = {
  VERSION_CODIGO: '2026-12-13d',   // cambiarla al desplegar código nuevo: invalida las vistas precalculadas (si no, quedan las viejas hasta 6 h)
  VENTANA_COM_MESES: 12,         // ventana por defecto de comisiones/ROA/productores
  CACHE_TTL: 21600,              // segundos (6 h = máximo de Apps Script). Los datos se refrescan solos con instalarDisparador() y con el botón Actualizar
  COSTOS_BANCOS_MODO: 'exacto',  // 'exacto' = solo conceptos "Costo Alfa"/"Costo Beta" (decisión de negocio) | 'todos' = categoría "Costos operativos"
  BANCO_MODO: 'exacto',          // 'exacto' = solo ALFA/BETA | 'normalizado' = "Beta - DVP" => BETA
  ACTIVO_DISTINTO: 'cusip',      // 'cusip' | 'isin' | 'desc' -> "AUM promedio por activo"
  HIST_PESADO_DESDE: '2024-06',  // desde cuándo se guarda el detalle por productor
  EXCLUIR_PRODUCTORES: ['(EN BLANCO)', 'INTERNOS'],
  MESA: 'MESA CENTRAL',
  BLANCO: '(EN BLANCO)',
  // ---- Solapa "Recomendaciones": umbrales de las reglas (ver CLAUDE.md, sección Recomendaciones). Porcentajes en puntos (5 = 5 %).
  RECO: {
    VAR_AUM_PCT: 5,            // alerta si el AUM total cambia ±5 % o más contra el mes anterior
    VAR_COM_PCT: 15,           // alerta si la comisión bruta cambia ±15 % o más contra el mes anterior
    DESVIO_ROA_PCT: 15,        // alerta si la ROA del mes se aparta ±15 % o más de su media de 12 meses
    GASTOS_ALERTA_PCT: 15,     // alerta si los gastos del mes superan en 15 % o más su media de 6 meses
    TOP_CUENTAS: 10,           // concentración: tamaño del "top N" de cuentas
    CONC_TOP_AMBAR: 35,        // % del AUM en el top N: ámbar desde 35 %
    CONC_TOP_ROJO: 50,         // ... rojo desde 50 %
    CONC_CUENTA_MAX: 10,       // % del AUM en una sola cuenta que dispara alerta
    CONC_PRODUCTOR_MAX: 25,    // % del AUM en un solo productor que dispara alerta
    Z_PRODUCTOR: 1,            // productores a más de 1 desvío estándar de la media de rendimiento
    PROD_AUM_MIN_PCT: 1,       // productores con menos del 1 % del AUM no se comparan (cartera chica)
    OPORT_AUM_MIN: 500000,     // oportunidad: cuentas con AUM ≥ 500.000 € ...
    OPORT_MAX_OPS: 2,          // ... y como máximo 2 operaciones en los últimos 12 meses
    OPORT_MAX_FILAS: 15,
    CREC_AUM_VERDE: 5,         // semáforo crecimiento interanual de AUM: verde ≥ 5 %, ámbar ≥ 0 %, rojo < 0 %
    MARGEN_VERDE: 15,          // semáforo margen YTD (resultado / ingresos): verde ≥ 15 %, ámbar ≥ 5 %, rojo < 5 %
    MARGEN_AMBAR: 5,
    ROA_RATIO_AMBAR: 90,       // semáforo ROA 12 m vs. año anterior: verde ≥ 100 %, ámbar ≥ 90 %, rojo < 90 %
    NUEVAS_AMBAR: 70           // semáforo cuentas nuevas del mes vs. media 12 m: verde ≥ 100 %, ámbar ≥ 70 %, rojo < 70 %
  }
};

// ===================== HELPERS =====================
const H = {
  s: v => (v === null || v === undefined) ? '' : String(v).trim(),
  up: v => H.s(v).toUpperCase(),
  num: v => (typeof v === 'number' && isFinite(v)) ? v : 0,
  isErr: v => typeof v === 'string' && v.charAt(0) === '#',
  addM: (ym, k) => {
    const t = (+ym.slice(0, 4)) * 12 + (+ym.slice(5, 7) - 1) + k;
    const y = Math.floor(t / 12), m = t - y * 12 + 1;
    return y + '-' + (m < 10 ? '0' : '') + m;
  },
  rango: (d, h) => { const out = []; for (let m = d; m <= h; m = H.addM(m, 1)) out.push(m); return out; },
  r2: x => Math.round(x * 100) / 100
};
const PERIODO_RE = /^\d{4}-\d{2}$/;
function acum(o, k, v) { o[k] = (o[k] || 0) + v; }
function nested(o, k) { return o[k] || (o[k] = {}); }
function prodKey(v) { const p = H.up(v); return (p === '' || p === 'N/A' || p === 'N/A - DVP') ? CFG.BLANCO : p; }
/** Productor que NO cuenta como cuenta de cliente: DVP (ej. "N/A - DVP") e INTERNOS. Se decide por la columna Productor, no por la Fecha. */
function prodExcluido(v) { const u = H.up(v).replace(/[^A-Z]/g, ''); return u.indexOf('DVP') >= 0 || u === 'INTERNOS' || u === 'INTERNO'; }
function bancoCli(v) { const b = H.up(v); if (b === 'ALFA') return 'ALFA'; if (b === 'BETA') return 'BETA'; if (b.indexOf('BETA') === 0) return 'BETA DVP'; return 'OTROS'; }
function bancoKey(v) { const b = H.up(v); return (CFG.BANCO_MODO === 'normalizado' && b.indexOf('BETA') === 0) ? 'BETA' : b; }
function tipoCanon(v) { const t = H.s(v); return t ? t.charAt(0).toUpperCase() + t.slice(1) : '(Sin tipo)'; }

function leerHoja(ss, nombre, cols) {
  const sh = ss.getSheetByName(nombre);
  if (!sh) throw new Error('Falta la pestaña "' + nombre + '"');
  const v = sh.getDataRange().getValues();
  const head = v.shift().map(H.s);
  const idx = {};
  cols.forEach(c => {
    const j = head.indexOf(c);
    if (j < 0) throw new Error('Pestaña "' + nombre + '": falta la columna "' + c + '"');
    idx[c] = j;
  });
  return { rows: v, idx: idx };
}

// ===================== CUBO DE DATOS =====================
/** Lee el Sheet y arma agregados mensuales. No incluye datos personales (nombres, payouts). */
function construirCubo(ss) {
  ss = ss || abrirSheet();
  const tz = ss.getSpreadsheetTimeZone();
  const ym = v => v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM') : null;
  const HIST = CFG.HIST_PESADO_DESDE;
  const cubo = {
    version: 1, generado: new Date().toISOString(), calidad: {},
    com: {}, comProd: {}, prodCli: {}, netoProd: {},
    fact: {}, gastos: {},
    aum: {}, aumBanco: {}, aumProd: {}, ctasAum: {}, ctasAumProd: {}, nuevas: {},
    activos: {}, aumExcl: {}, ctasTot: {},
    ctaAum: {}, ctaOps: {}, ctaProd: {}   // por cuenta (solo Id, sin nombres): para la solapa Recomendaciones
  };
  const cal = cubo.calidad;

  // ---- Clientes
  const C = leerHoja(ss, 'Clientes', ['Id_cliente', 'Productor', 'Banco', 'Fecha']);
  const cli = {};
  cal.clientesSinFecha = 0;
  C.rows.forEach(r => {
    const id = H.s(r[C.idx.Id_cliente]); if (!id) return;
    const prod = prodKey(r[C.idx.Productor]);
    cli[id] = { prod: prod, banco: bancoCli(r[C.idx.Banco]), m: ym(r[C.idx.Fecha]), excl: prodExcluido(r[C.idx.Productor]) };
    const m = ym(r[C.idx.Fecha]);
    if (m) { const o = nested(cubo.nuevas, m); acum(o, 'total', 1); acum(o, prod, 1); } else cal.clientesSinFecha++;
  });
  // Cantidad de cuentas = Id_cliente distintos de Clientes, excepto Productor DVP / INTERNOS (decisión de negocio: por Productor, NO por Fecha).
  // Una cuenta de productor real sin Fecha SÍ cuenta (se acumula en 'sinFecha') y se informa en el control de calidad.
  Object.keys(cli).forEach(id => { const x = cli[id]; if (!x.excl) { acum(cubo.ctasTot, x.m || 'sinFecha', 1); cubo.ctaProd[id] = x.prod; } });
  cal.clientesDistintos = Object.keys(cli).length;
  cal.clientes = C.rows.length;

  // ---- Trades
  const T = leerHoja(ss, 'Trades', ['Id_cliente', 'Banco', 'Comision', 'Productor', 'Neto Productor', 'Periodo', 'Costo Bruto']);
  const ti = T.idx;
  cal.trades = T.rows.length; cal.tradesSinPeriodo = 0; cal.tradesOtroBanco = 0;
  T.rows.forEach(r => {
    const p = ym(r[ti.Periodo]);
    if (!p) { cal.tradesSinPeriodo++; return; }
    const bnk = bancoKey(r[ti.Banco]);
    const comRaw = r[ti.Comision], com = H.num(comRaw);
    const prodT = H.up(r[ti.Productor]);
    const esMesa = prodT === CFG.MESA;
    const esPS = bnk === 'ALFA' || bnk === 'BETA';
    if (!esPS) cal.tradesOtroBanco++;
    if (esPS) {
      acum(nested(cubo.com, p), bnk, com);
      if (p >= HIST) acum(nested(nested(cubo.comProd, p), prodT), bnk, com);
    }
    if (!esMesa) acum(cubo.netoProd, p, H.num(r[ti['Neto Productor']]));
    if (p >= HIST) {
      const idT = H.s(r[ti.Id_cliente]);
      if (idT) acum(nested(cubo.ctaOps, p), idT, 1);   // operaciones por cuenta y mes (todas las mesas y bancos)
      const c = cli[idT];
      const key = c ? c.prod : CFG.BLANCO;
      const o = nested(cubo.prodCli, p);
      const a = o[key] || (o[key] = [0, 0, 0, 0, 0]);   // [sinMesa, mesa, comPS, costoBruto, ops]
      if (esMesa) a[1] += com; else { a[0] += com; if (typeof comRaw === 'number') a[4]++; }
      if (esPS) a[2] += com;
      a[3] += H.num(r[ti['Costo Bruto']]);
    }
  });

  // ---- Facturacion
  const F = leerHoja(ss, 'Facturacion', ['Banco', 'Valor', 'Periodo']);
  F.rows.forEach(r => {
    const p = ym(r[F.idx.Periodo]); if (!p) return;
    acum(nested(cubo.fact, p), H.up(r[F.idx.Banco]), H.num(r[F.idx.Valor]));
  });

  // ---- Gastos
  const G = leerHoja(ss, 'Gastos', ['Fecha', 'Concepto', 'Tipo', 'Categoria', 'Valor']);
  G.rows.forEach(r => {
    const m = ym(r[G.idx.Fecha]); if (!m) return;
    (cubo.gastos[m] || (cubo.gastos[m] = [])).push([H.s(r[G.idx.Tipo]), H.s(r[G.idx.Concepto]), H.s(r[G.idx.Categoria]), H.num(r[G.idx.Valor])]);
  });

  // ---- Aums
  const U = leerHoja(ss, 'Aums', ['Id_cliente', 'Valor', 'Fecha']);
  cal.aumsSinFecha = 0;
  const sumaId = {};   // mes -> Id_cliente -> suma de AUM del mes
  U.rows.forEach(r => {
    const m = ym(r[U.idx.Fecha]); if (!m) { cal.aumsSinFecha++; return; }
    const v = H.num(r[U.idx.Valor]);
    const c = cli[H.s(r[U.idx.Id_cliente])];
    const prod = c ? c.prod : CFG.BLANCO, banco = c ? c.banco : 'OTROS';
    acum(cubo.aum, m, v);
    acum(nested(cubo.aumBanco, m), banco, v);
    if (c && c.excl) acum(cubo.aumExcl, m, v);   // AUM de cuentas DVP/INTERNOS (informativo)
    if (m >= HIST) acum(nested(cubo.aumProd, m), prod, v);
    acum(nested(sumaId, m), H.s(r[U.idx.Id_cliente]), v);
  });
  // AUM por cuenta de los meses que pueden ser período de reporte (y el anterior), solo cuentas con ficha y no excluidas
  const desdeCta = H.addM(HIST, 12);
  Object.keys(sumaId).forEach(m => {
    if (m < desdeCta) return;
    const o = nested(cubo.ctaAum, m), sm = sumaId[m];
    Object.keys(sm).forEach(id => { if (sm[id] > 0 && cubo.ctaProd[id] !== undefined) o[id] = H.r2(sm[id]); });
  });

  // Cuentas con AUM = Id_cliente distintos de la pestaña Aums con suma de AUM del mes > 0, solo cuentas de Clientes que no son DVP/INTERNOS (banco/productor según Clientes)
  Object.keys(sumaId).forEach(m => {
    const sm = sumaId[m], cb = nested(cubo.ctasAum, m);
    Object.keys(sm).forEach(id => {
      if (!(sm[id] > 0)) return;
      const c = cli[id];
      if (!c || c.excl) { acum(cubo.calidad, 'aumCuentasExcluidas_' + m, 1); return; }   // sin ficha en Clientes o productor DVP/INTERNOS = no se cuenta
      const banco = c.banco, prod = c.prod;
      acum(cb, banco, 1); acum(cb, 'total', 1);
      if (m >= HIST) acum(nested(cubo.ctasAumProd, m), prod, 1);
    });
  });

  // ---- Activos
  const V = leerHoja(ss, 'Activos', ['CUSIP', 'ISIN', 'Descripcion', 'Valor', 'Tipo', 'Tipo de Fondo', 'Periodo']);
  const vi = V.idx, SEP = '\u0001', sets = {};
  V.rows.forEach(r => {
    const m = ym(r[vi.Periodo]); if (!m) return;
    const v = H.num(r[vi.Valor]), tipo = tipoCanon(r[vi.Tipo]);
    const a = cubo.activos[m] || (cubo.activos[m] = { tipo: {}, familia: {}, tbill: 0 });
    const t = a.tipo[tipo] || (a.tipo[tipo] = [0, 0, 0, 0]);   // [suma, distintosCusip, distintosIsin, distintosDesc]
    t[0] += v;
    const S = sets[m + SEP + tipo] || (sets[m + SEP + tipo] = [new Set(), new Set(), new Set()]);
    S[0].add(H.s(r[vi.CUSIP])); S[1].add(H.s(r[vi.ISIN])); S[2].add(H.s(r[vi.Descripcion]));
    const fam = H.up(r[vi['Tipo de Fondo']]);
    if (fam === 'TBILL') a.tbill += v;
    if (tipo === 'Mfunds Open-end') acum(a.familia, fam === '' ? 'SIN FAMILIA' : fam, v);
  });
  Object.keys(sets).forEach(k => {
    const p = k.split(SEP), t = cubo.activos[p[0]].tipo[p[1]];
    t[1] = sets[k][0].size; t[2] = sets[k][1].size; t[3] = sets[k][2].size;
  });
  return cubo;
}

// ===================== CONFIG / PERÍODOS =====================
/** Pestaña opcional "Config": A = "Período publicado", B = fecha o texto yyyy-MM. */
function leerPublicado(ss) {
  const sh = ss.getSheetByName('Config');
  if (!sh) return null;
  const tz = ss.getSpreadsheetTimeZone(), v = sh.getDataRange().getValues();
  for (let i = 0; i < v.length; i++) {
    const k = H.up(v[i][0]).replace('Í', 'I');
    if (k === 'PERIODO PUBLICADO') {
      const x = v[i][1];
      if (x instanceof Date) return Utilities.formatDate(x, tz, 'yyyy-MM');
      const t = H.s(x);
      if (/^\d{4}-\d{2}/.test(t)) return t.slice(0, 7);
    }
  }
  return null;
}

function estadoPeriodos(cubo) {
  const minM = H.addM(CFG.HIST_PESADO_DESDE, 13);
  const cand = Object.keys(cubo.gastos)
    .filter(m => m >= minM && (cubo.aum[m] || 0) > 0 && cubo.activos[m] && cubo.fact[H.addM(m, -1)])
    .sort();
  const pub = cubo.publicado || null;
  const visibles = pub ? cand.filter(m => m <= pub) : cand;
  return { publicado: pub, candidatos: cand, visibles: visibles, defaultReporte: visibles.length ? visibles[visibles.length - 1] : null };
}

// ===================== CACHÉ =====================
const CHUNK = 30000;
const PREF = () => 'pre' + CFG.VERSION_CODIGO + ':';
function huella(ss, publicado) {
  const n = ['Trades', 'Aums', 'Activos', 'Gastos', 'Facturacion', 'Clientes'].map(x => {
    const sh = ss.getSheetByName(x); return sh ? sh.getLastRow() : 0;
  });
  return n.join('-') + '-' + (publicado || 'auto') + '-' + CFG.VERSION_CODIGO + '-v' + 1 + CFG.COSTOS_BANCOS_MODO.charAt(0) + CFG.BANCO_MODO.charAt(0) + CFG.ACTIVO_DISTINTO.charAt(0);
}
function leerCache(cache, fp) {
  const n = +cache.get('cubo:' + fp + ':n'); if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push('cubo:' + fp + ':' + i);
  const got = cache.getAll(keys);
  let s = ''; for (let i = 0; i < n; i++) { const c = got[keys[i]]; if (c === undefined || c === null) return null; s += c; }
  try { return JSON.parse(s); } catch (e) { return null; }
}
function guardarCache(cache, fp, cubo) {
  try {
    const s = JSON.stringify(cubo), put = {}, n = Math.ceil(s.length / CHUNK);
    for (let i = 0; i < n; i++) put['cubo:' + fp + ':' + i] = s.slice(i * CHUNK, (i + 1) * CHUNK);
    put['cubo:' + fp + ':n'] = String(n);
    cache.putAll(put, CFG.CACHE_TTL);
  } catch (e) { /* la caché es opcional */ }
}
function obtenerCubo(forzar) {
  const ss = abrirSheet();
  const publicado = leerPublicado(ss), fp = huella(ss, publicado), cache = CacheService.getScriptCache();
  if (!forzar) { const c = leerCache(cache, fp); if (c) return c; }
  const cubo = construirCubo(ss);
  cubo.publicado = publicado; cubo.huella = fp;
  guardarCache(cache, fp, cubo);
  return cubo;
}

// ===================== ACCESO Y API =====================
function verificarAcceso(k) {
  // Clave OPCIONAL (propiedad del script CLAVE_ACCESO): vacía = el acceso se controla solo con el link /exec (ID largo y aleatorio).
  // Si se completa (mín. 6 caracteres, solo letras/números), la portada pide el código; 10 fallos en 10 min bloquean el acceso 10 min.
  const clave = propiedad('CLAVE_ACCESO');
  if (!clave) return;
  if (clave.length < 6 || !/^[A-Za-z0-9]+$/.test(clave)) throw new Error('CLAVE_ACCESO inválida (mín. 6 caracteres, solo letras y números, o déjala vacía)');
  let cache = null; try { cache = CacheService.getScriptCache(); } catch (e) {}
  const fallos = cache ? Number(cache.get('fallos_acceso') || 0) : 0;
  if (fallos >= 10) throw new Error('Acceso bloqueado temporalmente por intentos fallidos. Reinténtalo en 10 minutos.');
  let ok = typeof k === 'string' && k.length === clave.length;
  if (ok) { let d = 0; for (let i = 0; i < clave.length; i++) d |= clave.charCodeAt(i) ^ k.charCodeAt(i); ok = d === 0; }
  if (!ok) { if (cache) cache.put('fallos_acceso', String(fallos + 1), 600); throw new Error('No autorizado'); }
}
function validarPeriodo(p) { return (typeof p === 'string' && PERIODO_RE.test(p)) ? p : null; }

function doGet(e) {
  // La página (solo portada + código) se sirve siempre; los DATOS exigen la clave en cada llamada (verificarAcceso).
  // Si el link trae ?k=CLAVE (formato anterior) se pasa a la portada solo si tiene forma válida (evita inyección).
  const k = String((e && e.parameter && e.parameter.k) || '');
  const kSeguro = /^[A-Za-z0-9]{1,64}$/.test(k) ? k : '';
  // ?admin=1 en la URL de la web app habilita la página "Auditoría de datos" (el iframe de Apps Script no recibe la query)
  let html = HtmlService.createHtmlOutputFromFile('Index').getContent().replace("window.__K__='';", "window.__K__='" + kSeguro + "';");
  if (e && e.parameter && e.parameter.admin === '1') html = html.replace('window.__ADMIN__=false;', 'window.__ADMIN__=true;');
  return HtmlService.createHtmlOutput(html)
    .setTitle('Valtria Capital — Reporte gerencial')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Portada: valida el código ingresado. Nunca lanza error. k vacío NO cuenta como intento fallido. */
function acceso(k) {
  const clave = propiedad('CLAVE_ACCESO');
  if (!clave) return { ok: true, requiere: false };
  if (!k) return { ok: false, requiere: true };
  try { verificarAcceso(String(k)); return { ok: true, requiere: true }; }
  catch (err) { return { ok: false, requiere: true, msg: /bloqueado/i.test(err.message) ? err.message : 'Código incorrecto' }; }
}

/** Estado general: períodos disponibles y metadatos del cubo. */
function armarEstado(cubo, t0) {
  const est = estadoPeriodos(cubo);
  return { ok: true, publicado: est.publicado, reportes: est.visibles, defaultReporte: est.defaultReporte,
           generado: cubo.generado, calidad: cubo.calidad, version: CFG.VERSION_CODIGO, ventana: CFG.VENTANA_COM_MESES, ms: Date.now() - (t0 || Date.now()) };
}
function getEstado(k) {
  verificarAcceso(k);
  const pre = getGrande(CacheService.getScriptCache(), PREF() + 'estado');
  if (pre) return pre;
  return armarEstado(obtenerCubo(false), Date.now());
}

/** nombre: comisiones | comparacion | productores | cuentas | aum | roa | comparacionRoa | activos | resultado | detalle */
function getVista(nombre, prm, k) {
  verificarAcceso(k);
  prm = prm || {};
  const Mq = validarPeriodo(prm.periodoReporte);
  if (Mq && !prm.refrescar && !prm.desde && !prm.hasta && !prm.periodo) {   // camino rápido: vista ya calculada
    const pre = getGrande(CacheService.getScriptCache(), PREF() + 'todo:' + Mq);
    if (pre && pre[nombre]) return pre[nombre];
  }
  const cubo = obtenerCubo(!!prm.refrescar), est = estadoPeriodos(cubo);
  const M = validarPeriodo(prm.periodoReporte) || est.defaultReporte;
  if (!M || est.visibles.indexOf(M) < 0) throw new Error('Período no disponible: ' + M);
  const f = VISTAS[nombre];
  if (!f) throw new Error('Vista desconocida: ' + nombre);
  return f(cubo, { periodoReporte: M, desde: validarPeriodo(prm.desde), hasta: validarPeriodo(prm.hasta), periodo: validarPeriodo(prm.periodo) });
}

/** Detalle de cuentas nuevas del período (única función que devuelve nombres de clientes). */
function getNuevasCuentas(periodoReporte, k) {
  verificarAcceso(k);
  const M = validarPeriodo(periodoReporte); if (!M) throw new Error('Período inválido');
  let cache = null; try { cache = CacheService.getScriptCache(); } catch (e) {}
  const ck = 'nuevas:' + CFG.VERSION_CODIGO + ':' + M;
  if (cache) { const hit = cache.get(ck); if (hit) { try { return JSON.parse(hit); } catch (e) {} } }
  const ss = abrirSheet(), tz = ss.getSpreadsheetTimeZone();
  const C = leerHoja(ss, 'Clientes', ['Id_cliente', 'Nombre', 'Productor', 'Banco', 'Fecha']);
  const U = leerHoja(ss, 'Aums', ['Id_cliente', 'Valor', 'Fecha']);
  const aum = {};   // Id_cliente -> AUM del período de reporte (suma de las filas del mes)
  U.rows.forEach(r => {
    const f = r[U.idx.Fecha]; if (!(f instanceof Date) || Utilities.formatDate(f, tz, 'yyyy-MM') !== M) return;
    const id = H.s(r[U.idx.Id_cliente]); aum[id] = (aum[id] || 0) + H.num(r[U.idx.Valor]);
  });
  const out = C.rows
    .filter(r => r[C.idx.Fecha] instanceof Date && Utilities.formatDate(r[C.idx.Fecha], tz, 'yyyy-MM') === M)
    .map(r => { const id = H.s(r[C.idx.Id_cliente]);
      return { productor: prodKey(r[C.idx.Productor]), nombre: H.s(r[C.idx.Nombre]), banco: bancoCli(r[C.idx.Banco]),
               fecha: Utilities.formatDate(r[C.idx.Fecha], tz, 'yyyy-MM-dd'), aum: Object.prototype.hasOwnProperty.call(aum, id) ? aum[id] : null }; })
    .sort((a, b) => a.productor < b.productor ? -1 : a.productor > b.productor ? 1 : (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  if (cache) { try { cache.put(ck, JSON.stringify(out), 1800); } catch (e) {} }
  return out;
}

function refrescarCache(k) { verificarAcceso(k); precalcular(); return getEstado(k); }