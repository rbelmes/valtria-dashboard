# CLAUDE.md: Valtria Capital — tablero gerencial (proyecto de portfolio)

## 0. Para quien retome el proyecto
- Responder en español, directo. Rama pide preguntas de opción múltiple solo para lo importante, plan por fases con su "OK" y auditoría contando qué se revisó y qué se encontró.
- Datos 100 % ficticios. Rama tiene OK de su empleador para mostrar el tablero y sus reglas con datos, nombres y marca ficticios. Nunca usar nombres, logos, ids, claves ni montos reales.
- Entorno de Rama: Google Cloud Shell (sin entorno local), GitHub personal `rbelmes`, push con token leído por `read -s` (nunca pedir el token en el chat). Sin rsync.
- Mantener este archivo al día al cerrar cada tarea (estado, decisiones, changelog).

## 1. Qué es
Tablero web que reemplaza un reporte mensual estático en PDF. Lo usa gerencia para navegar y buscar información.
Se alimenta de un Google Sheet "madre" que se carga por partes mes a mes; el tablero refleja los cambios sin reexportar.
Empresa ficticia: **Valtria Capital** (gestora de patrimonios en España), bancos custodios ALFA, BETA (y GAMMA, residual).

## 2. Arquitectura
- Backend: Google Apps Script (V8), solo lectura sobre el Sheet (`spreadsheets.readonly`). Se eligió en lugar de Firebase.
- Frontend: un único `Index.html` (HTML/CSS/JS), gráficos con ECharts 5.5.0 (CDN jsDelivr), sin frameworks. Texto siempre por `textContent`.
- Archivos (`apps-script/`): `Code.gs` (configuración, lectura, "cubo" de agregados, caché, acceso, API), `Vistas.gs` (una función pura por pantalla), `Rapido.gs` (precálculo y disparador), `Calidad.gs` (auditoría de datos), `appsscript.json`.
- Configuración fuera del código: Propiedades del script `SHEET_ID` (obligatoria) y `CLAVE_ACCESO` (opcional, mín. 6 letras/números). Función `propiedad()` y `abrirSheet()` en Code.gs.
- Rendimiento: caché en trozos de 30.000 caracteres (6 h); disparador cada 30 min en horario laboral (Europe/Madrid, lun-vie 7-21); una sola llamada (`getInicio`) trae las 10 vistas; cambiar de pestaña es instantáneo.
- Acceso: web app ejecutada como el dueño, acceso "cualquiera", clave opcional validada en el servidor y bloqueo tras 10 fallos en 10 min. La página de auditoría (`?admin=1`) solo se oculta en la UI: sus datos tienen el mismo nivel de acceso que el resto.
- **Demo estática (`docs/`, GitHub Pages)**: `tools/build-demo.mjs` copia `Index.html` e inyecta en `<head>` tres scripts: `datos.js` (dataset ficticio), `gas-shim.js` (simulador mínimo de SpreadsheetApp, Utilities.formatDate, CacheService, PropertiesService, ScriptApp, Logger + objeto `Mock`) y `backend.js` (los 4 `.gs` concatenados SIN cambios). La demo ejecuta el backend real: no hay reglas duplicadas.
- Datos ficticios: `datos/generar_datos.py` (semilla fija 20261213) genera `demo-datos.json` y `valtria-hoja-madre.xlsx` (para subir a Drive). Incluye errores de carga a propósito para la página de auditoría.
- Sin clasp (decisión 2026-12-13): los `.gs` se versionan en el repo y se pegan a mano en el editor. Evita otro login OAuth en Cloud Shell. Se puede sumar más adelante.

## 3. Modelo de datos (Sheet madre; fechas de período siempre al día 1 del mes)
Los nombres de columna deben ser exactos.
| Pestaña | Columnas |
|---|---|
| Clientes | Id_cliente, Nombre, Productor, Banco, Fecha (alta) |
| Trades | Id_trade, Fecha, Id_cliente, Banco, CUSIP, Cantidad, Comision, Costo Trade, Productor, Payout Productor, Neto Productor, Periodo, Costo Bruto |
| Facturacion | Banco, Valor, Periodo |
| Gastos | Fecha, Concepto, Tipo (Fijo / Eventual), Categoria, Valor |
| Aums | Id_cliente, Valor, Fecha |
| Activos | CUSIP, ISIN, Descripcion, Valor, Tipo, Tipo de Fondo, Periodo |
| Config | sin encabezado. A: "Período publicado", B: yyyy-MM (opcional) |

Valores con significado: bancos ALFA y BETA (también "BETA - DVP"); productor "MESA CENTRAL" = la mesa propia; "INTERNOS" y "N/A - DVP" no cuentan como cuentas de cliente; productor vacío = "(EN BLANCO)"; Tipo de activo "Cash" y "Mfunds Open-end"; Tipo de Fondo "TBILL" y familias de fondos; categoría de gasto "Costos operativos"; conceptos "Pago a productores...", "Costo Alfa", "Costo Beta".
Dataset demo: 2024-06 a 2026-11 (Trades y Facturación hasta 2026-10), ~387 clientes, 12 productores + mesa, ~12.000 operaciones, AUM ~190→300 M€. CUSIP con prefijo Z e ISIN con prefijo ZZ (no existen).

## 4. Reglas de negocio
- Período Reporte = mes M (gastos, AUM, activos, cuentas). Período Comisionado = M-1 (comisiones, ROA, facturación).
- Un mes está disponible si tiene Gastos, AUM > 0 y Activos de M, y Facturación de M-1; además M >= HIST_PESADO_DESDE + 13 meses y M <= período publicado. El último mes puede estar incompleto.
- Ventana por defecto de comisiones/ROA/productores: 12 meses. Resultado y detalle: YTD.
- Comisión bruta = Comision de ALFA + BETA.
- ROA bruta(p) = comisión(p) / AUM(p) x 100.
- ROA neta(p) = (facturación(p) - Neto Productor sin mesa(p) - costos de bancos(p+1)) / AUM(p) x 100.
- ROA acumulado = suma de ROA mensuales (decisión tomada, no promediar).
- Costos de bancos: solo concepto exactamente "Costo Alfa" / "Costo Beta" (el dataset trae "Costo Alfa ajuste" para mostrar que no entra).
- Ganancia por productor = comisión ALFA+BETA - Costo Bruto. ROA acumulado por productor = suma mensual de (comisión todos los bancos - Costo Bruto) / AUM total del mes.
- Resultado mensual(M) = facturación(M-1) - gastos(M). En el gráfico de facturación por banco, todo lo que no es BETA se asigna a ALFA.
- Detalle: ingresos netos = facturación(M-1) - pago a productores(M); gastos netos = -(gastos(M) - pago a productores(M)); promedio de AUM = AUM ALFA+BETA desplazado -1 mes.
- "(EN BLANCO)" e "INTERNOS" salen de rankings, tablas y treemap, pero se mantienen en los totales de AUM.
- Cuentas con AUM = ids distintos de Aums con suma > 0 en el mes, con ficha en Clientes y no excluidos. Cantidad de cuentas = ids de Clientes no excluidos con alta <= M (sin fecha también cuentan).
- Familias de fondos: solo para activos "Mfunds Open-end".

## 5. Pantallas
1. Comisiones · 2. Comparación de comisiones · 3. Productores · 4. Cuentas · 5. AUM · 6. ROA · 7. Comparación ROA · 8. Activos · 9. Resultado mensual · 10. Detalle YTD. Extra: "Auditoría de datos" (`?admin=1`).

## 6. UX
- Portada de entrada SIEMPRE visible (pedido de Rama 2026-12-13): video de fondo en bucle + logo + "Reporte gerencial" + subtítulo con animación de entrada + botón Entrar. Sin `CLAVE_ACCESO` (demo) Entrar pasa directo; con clave abre la ventana de código. `?portada=0` la salta (capturas, enlaces directos); en la demo `?codigo=1` simula la clave (`123456`).
- Video de portada propio y libre de derechos: generado por código (`marca/video/anim.html` + `rec.mjs` → frames → ffmpeg, 960x540, 8 s, 24 fps, ~270 KB). Va embebido en base64 en `Index.html` (const `VIDEO`, más `POSTER` jpg) porque Apps Script sirve un único HTML.
- Rankings (Productores AUM y Ganancia, Cuentas top 10) en barras HORIZONTALES con `Ch.hbar` (nombres a la izquierda, valor al final; desplazamiento si no entran) para que no se pisen etiquetas. Activos > Distribución por cartera: leyenda a la derecha de la torta (debajo solo en tarjetas < 440 px).
- Encabezado de una fila; selector de período; botón Actualizar; "Imprimir" = página actual en 16:9; "Reporte PDF" = portada + 10 pestañas.
- Identidad propia (2026-12-13b, pedida por Rama para no parecerse al tablero de su empresa): tema CLARO, azul noche `#13283f` + verde azulado `#00968a` + violeta `#6a4ce2`. Prohibido volver al oscuro + dorado. Detalle, paleta validada y roles en `marca/paleta.md`; logos SVG en `marca/`.
- Formato es-ES con euros (`F.money`, `F.cur`, `F.compact` en Index.html); adaptable a celular.
- Marca en un solo lugar: `const MARCA` al inicio del JS de Index.html (nombre, versión, logo oscuro, logo claro). Colores de gráficos en `Ch.C` (roles) y `Ch.PAL`/`Ch.pal(i)` (8 tonos en orden fijo, luego grises).

## 7. Cómo trabajar
- Editar SIEMPRE `apps-script/`. Después: `node tools/build-demo.mjs` y probar `python3 -m http.server 8080 -d docs`.
- Al desplegar código nuevo en Apps Script, cambiar `CFG.VERSION_CODIGO` (Code.gs) y `MARCA.version` (Index.html). Colores nuevos: validarlos con el script del skill dataviz y anotarlos en `marca/paleta.md`.
- Regenerar datos: `python3 datos/generar_datos.py` y luego el build.

## 8. Estado (2026-12-13)
- Fases 1-3 hechas: limpieza y marca, datos ficticios + demo con backend real, auditoría (cálculos verificados a mano en Python contra los datos crudos, 0 NaN en 17 períodos × 10 vistas, 0 errores de consola, reporte PDF de 11 páginas).
- Fase 4 hecha: repo publicado por Rama en `rbelmes/valtria-dashboard`, Pages desde `main` /docs (https://rbelmes.github.io/valtria-dashboard/). Rama revisa página por página; aprobadas: Comisiones, Comp. Comisiones, AUM, ROA, Comp. ROA, Resultado, Detalle.
- NO probado en Apps Script real (solo con el simulador). Pendiente: montarlo con el xlsx en una cuenta de Google y probar la web app.

## 9. Pendientes / ideas
- Probar el despliegue real en Apps Script (pasos en README).
- Sumar el proyecto al portfolio personal (rbelmes.github.io) con miniatura.
- Opcional: clasp; versión en inglés del README.
- Ojo: el backend (.gs) no cambia desde 2026-12-13a; solo Index.html (web 2026-12-13c).
- Conocido: en modo admin, por debajo de 1440 px la barra de pestañas necesita desplazamiento horizontal. Los selectores de mes (`input type=month`) muestran el idioma del navegador.

## 10. Changelog
- 2026-12-13 — v2026-12-13c (revisión de Rama en Pages): portada con video propio y presentación, sin código; rankings horizontales sin etiquetas pisadas (Productores y top 10 de Cuentas, ganancia muestra también operaciones en la etiqueta); leyenda de la torta de Activos sin superposición. Resto de pantallas aprobado por Rama sin cambios.
- 2026-12-13 — v2026-12-13b: identidad visual nueva completa (Rama no quería parecido con el tablero de su empresa): tema claro, logo e isotipo nuevos (V de dos trazos verde azulado + violeta), favicon, paleta de gráficos validada (contraste y daltonismo), roles de color fijos (Alfa/Beta, año anterior gris), portada y PDF rediseñados, separadores blancos en barras apiladas. Backend sin cambios.
- 2026-12-13 — v2026-12-13a: copia limpia recibida → marca Valtria Capital (logo SVG, sin video), es-ES/€, Europe/Madrid, voseo → tú, quitados comentarios del sistema original y páginas provisorias "Fase 3A"; SHEET_ID y CLAVE_ACCESO a Propiedades del script; scope de solo lectura; corregido bug de barras de ratio ROA recortadas al 100 %; barra de pestañas sin desborde de 1280 a 1920 px; botón "Reporte PDF"; generador de datos, simulador GAS y demo en docs/.
