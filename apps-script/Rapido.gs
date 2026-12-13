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