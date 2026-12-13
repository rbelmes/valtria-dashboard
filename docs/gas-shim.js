/**
 * Valtria Capital — Simulador mínimo de Google Apps Script para la demo estática.
 * Permite ejecutar los MISMOS archivos .gs del backend (Code, Vistas, Rapido, Calidad) en el navegador
 * leyendo los datos ficticios de window.DATOS en lugar del Sheet. No se duplica ninguna regla de negocio.
 * Solo implementa lo que usa el backend: SpreadsheetApp (lectura), Utilities.formatDate, CacheService,
 * PropertiesService, ScriptApp (vacío) y Logger.
 */
(function (G) {
  const FECHAS = { Fecha: true, Periodo: true };
  const aFecha = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : ''; };
  let hojas = null;
  function cargar() {
    if (hojas) return hojas;
    const T = (G.DATOS && G.DATOS.tablas) || {};
    hojas = {};
    Object.keys(T).forEach(nombre => {
      const t = T[nombre], idx = t.cols.map(c => !!FECHAS[c]);
      const filas = t.rows.map(r => r.map((v, i) => (idx[i] ? aFecha(v) : (v === null ? '' : v))));
      hojas[nombre] = nombre === 'Config' ? filas : [t.cols.slice()].concat(filas);   // Config no lleva encabezado
    });
    return hojas;
  }
  const hoja = valores => ({ getDataRange: () => ({ getValues: () => valores.map(r => r.slice()) }), getLastRow: () => valores.length });
  const libro = { getSheetByName: n => { const h = cargar()[n]; return h ? hoja(h) : null; }, getSpreadsheetTimeZone: () => 'Europe/Madrid' };
  G.SpreadsheetApp = { openById: () => libro };

  const p2 = n => (n < 10 ? '0' : '') + n;
  G.Utilities = {
    formatDate: (d, tz, fmt) => {
      const y = d.getFullYear(), M = p2(d.getMonth() + 1), D = p2(d.getDate());
      if (fmt === 'yyyy-MM') return y + '-' + M;
      if (fmt === 'yyyy-MM-dd') return y + '-' + M + '-' + D;
      if (fmt === 'u') return String(d.getDay() || 7);
      if (fmt === 'H') return String(d.getHours());
      throw new Error('formatDate: formato no simulado ' + fmt);
    }
  };

  const mem = {};
  const cache = {
    get: k => (k in mem ? mem[k] : null), put: (k, v) => { mem[k] = String(v); },
    getAll: ks => { const o = {}; ks.forEach(k => { if (k in mem) o[k] = mem[k]; }); return o; },
    putAll: o => { Object.keys(o).forEach(k => { mem[k] = String(o[k]); }); }
  };
  G.CacheService = { getScriptCache: () => cache };
  const props = { SHEET_ID: 'DEMO_LOCAL', CLAVE_ACCESO: '' };   // la demo no usa clave
  G.PropertiesService = { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) };
  G.ScriptApp = { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => { throw new Error('Sin disparadores en la demo'); } };
  G.Logger = { log: m => { if (G.console) console.log(m); } };

  /* Mock que espera el frontend (Index.html → API). Devuelve copias JSON, como google.script.run. */
  const run = f => new Promise((ok, ko) => setTimeout(() => { try { ok(JSON.parse(JSON.stringify(f()))); } catch (e) { ko(e); } }, 0));
  G.Mock = {
    estado: () => run(() => G.getEstado('')),
    inicio: M => run(() => G.getInicio(M || null, '')),
    vista: (nombre, prm) => run(() => G.getVista(nombre, prm || {}, '')),
    nuevas: M => run(() => G.getNuevasCuentas(M, '')),
    calidad: M => run(() => G.getControlCalidad(M, ''))
  };
})(typeof window !== 'undefined' ? window : globalThis);
