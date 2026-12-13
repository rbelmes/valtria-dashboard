/* Generado por tools/build-demo.mjs: no editar. */
/* ===== apps-script/Code.gs ===== */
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

/* ===== apps-script/Vistas.gs ===== */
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

/* ===== apps-script/Rapido.gs ===== */
/**
 * Valtria Capital — Carga rápida (solo lectura).
 * Idea: el tablero NO calcula nada al abrirse. Un disparador automático deja en caché el estado y las 10 vistas
 * de los últimos períodos; al abrir, una sola llamada (getInicio) los trae de la caché (~1-2 s).
 * Si la caché está vacía, se calcula en el momento (lento, una sola vez) y queda guardada.
 */
const PRE = { TTL: 21600, ULTIMOS: 3, TZ: 'Europe/Madrid', DESDE_H: 7, HASTA_H: 21, CADA_MIN: 30 };
const LOTE = 40;   // claves por llamada a putAll/getAll

function putGrande(cache, clave, obj, ttl) {
  const s = JSON.stringify(obj), n = Math.max(1, Math.ceil(s.length / CHUNK)), put = {};
  for (let i = 0; i < n; i++) put[clave + ':' + i] = s.slice(i * CHUNK, (i + 1) * CHUNK);
  put[clave + ':n'] = String(n);
  const ks = Object.keys(put);
  for (let i = 0; i < ks.length; i += LOTE) { const parte = {}; ks.slice(i, i + LOTE).forEach(k => { parte[k] = put[k]; }); cache.putAll(parte, ttl || PRE.TTL); }
}
function getGrande(cache, clave) {
  const n = +cache.get(clave + ':n'); if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(clave + ':' + i);
  let got = {};
  for (let i = 0; i < keys.length; i += LOTE) { const g = cache.getAll(keys.slice(i, i + LOTE)); Object.keys(g).forEach(k => { got[k] = g[k]; }); }
  let s = ''; for (let i = 0; i < n; i++) { const c = got[keys[i]]; if (c === undefined || c === null) return null; s += c; }
  try { return JSON.parse(s); } catch (e) { return null; }
}

const nombresVistas = () => Object.keys(VISTAS);
function vistasDe(cubo, M) {
  const o = {};
  nombresVistas().forEach(n => { try { o[n] = VISTAS[n](cubo, { periodoReporte: M, desde: null, hasta: null, periodo: null }); } catch (e) { /* esa vista se pedirá sola al abrir la pestaña */ } });
  return o;
}

/** Recalcula desde el Sheet y deja en caché el estado y las vistas de los últimos períodos. */
function precalcular() {
  const t0 = Date.now(), cache = CacheService.getScriptCache();
  const cubo = obtenerCubo(true), estado = armarEstado(cubo, t0);
  putGrande(cache, PREF() + 'estado', estado);
  (estado.reportes || []).slice(-PRE.ULTIMOS).forEach(M => {
    try { putGrande(cache, PREF() + 'todo:' + M, vistasDe(cubo, M)); }
    catch (e) { Logger.log('No se pudo guardar el período ' + M + ' en caché: ' + e.message); }   // ese período se calculará al pedirlo
  });
  return estado;
}

/** Una sola llamada al abrir (o al cambiar de período): estado + todas las vistas del período, desde la caché. */
function getInicio(periodo, k) {
  verificarAcceso(k);
  const t0 = Date.now(), cache = CacheService.getScriptCache();
  let cubo = null, estado = getGrande(cache, PREF() + 'estado');
  if (!estado) { cubo = obtenerCubo(false); estado = armarEstado(cubo, t0); try { putGrande(cache, PREF() + 'estado', estado); } catch (e) {} }
  const p = validarPeriodo(periodo), M = (p && estado.reportes.indexOf(p) >= 0) ? p : estado.defaultReporte;
  let vistas = M ? getGrande(cache, PREF() + 'todo:' + M) : null, desdeCache = !!vistas;
  if (M && !vistas) { cubo = cubo || obtenerCubo(false); vistas = vistasDe(cubo, M); try { putGrande(cache, PREF() + 'todo:' + M, vistas); } catch (e) {} }
  return { estado: estado, M: M, vistas: vistas || {}, desdeCache: desdeCache, ms: Date.now() - t0 };
}

// ---------- Disparador automático ----------
/** Ejecutar UNA vez a mano desde el editor: crea el refresco automático y hace la primera carga. */
function instalarDisparador() {
  quitarDisparador();
  ScriptApp.newTrigger('actualizarAuto').timeBased().everyMinutes(PRE.CADA_MIN).create();
  const e = precalcular();
  Logger.log('Disparador instalado: refresca cada ' + PRE.CADA_MIN + ' min (lun-vie ' + PRE.DESDE_H + ':00-' + PRE.HASTA_H + ':00; fuera de ese horario solo si la caché venció). Primera carga lista en ' + e.ms + ' ms. Períodos: ' + (e.reportes || []).slice(-PRE.ULTIMOS).join(', '));
}
function quitarDisparador() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'actualizarAuto').forEach(t => ScriptApp.deleteTrigger(t));
}
function actualizarAuto() {
  const ahora = new Date(), dow = +Utilities.formatDate(ahora, PRE.TZ, 'u'), hr = +Utilities.formatDate(ahora, PRE.TZ, 'H');
  const laboral = dow <= 5 && hr >= PRE.DESDE_H && hr < PRE.HASTA_H;
  if (!laboral && getGrande(CacheService.getScriptCache(), PREF() + 'estado')) return;   // fuera de horario solo se reconstruye si venció
  precalcular();
}

/* ===== apps-script/Calidad.gs ===== */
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
