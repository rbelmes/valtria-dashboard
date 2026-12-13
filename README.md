# Valtria Capital — Tablero gerencial (Google Apps Script + ECharts)

Tablero web interactivo que reemplaza el reporte mensual estático (PDF) de una gestora de patrimonios.
Gerencia navega 10 pantallas de comisiones, productores, cuentas, AUM, ROA, activos y resultados, filtra por período
y genera el PDF del mes con un clic. Los datos salen de un Google Sheet "madre" que se carga mes a mes: el tablero
refleja los cambios sin reexportar nada.

> **Proyecto de portfolio. Empresa, personas, cuentas, activos y montos son 100 % ficticios.**

**[▶ Ver la demo en vivo](https://rbelmes.github.io/valtria-dashboard/)** · [Auditoría de datos](https://rbelmes.github.io/valtria-dashboard/?admin=1#/calidad) · [Entrar directo sin portada](https://rbelmes.github.io/valtria-dashboard/?portada=0) · [Portada con código (123456)](https://rbelmes.github.io/valtria-dashboard/?codigo=1) · [Reporte PDF de ejemplo](capturas/reporte-ejemplo.pdf) · [Demo en inglés](https://rbelmes.github.io/valtria-dashboard/?lang=en)

![Portada](capturas/gate.png)

![Comisiones](capturas/comisiones.png)

**Bilingüe (ES / EN):** se elige en la portada; todo el tablero, los gráficos, las recomendaciones y el reporte PDF cambian de idioma, con números y fechas en el formato de cada uno.

## Qué muestra

| Pantalla | Contenido |
|---|---|
| Comisiones | Barras apiladas por productor (top 8), KPI, donut por banco y ranking por banco |
| Comp. Comisiones | Interanual total y por banco, con variación |
| Productores | Tabla ordenable con búsqueda, ranking por AUM y por ganancia + cantidad de operaciones |
| Cuentas | Evolución mensual, KPI, top 10 por productor y detalle de cuentas nuevas |
| AUM | Evolución, total, donut por banco y treemap por productor |
| ROA / Comp. ROA | ROA bruta y neta mensual, acumulados e interanual |
| Activos | Cartera por tipo con variación mensual, Cash, T-Bills y familias de fondos |
| Resultado | Gastos plegables por tipo, ingresos, egresos, resultado y acumulado |
| Detalle YTD | Ingresos, gastos y resultado netos con 6 KPI |
| Recomendaciones | Semáforo de 8 KPI, alertas con acción sugerida, rendimiento de productores, concentración del AUM y cuentas con potencial (reglas deterministas con umbrales configurables) |
| Auditoría (`?admin=1`) | Control de calidad del Sheet: ids repetidos, clientes sin productor/fecha/banco, productores mal escritos (Levenshtein), AUM u operaciones sin ficha |

| | |
|---|---|
| ![Productores](capturas/productores.png) | ![Resultado](capturas/resultado.png) |
| ![Activos](capturas/activos.png) | ![Auditoría](capturas/calidad.png) |

![Recomendaciones](capturas/recomendaciones.png)

| Portada (EN) | Recommendations (EN) |
|---|---|
| ![Portada en inglés](capturas/gate-en.png) | ![Recommendations](capturas/recomendaciones-en.png) |

## Identidad visual

Marca y paleta propias del proyecto: tema claro, azul noche + verde azulado + violeta, con paleta de gráficos validada para contraste y daltonismo. Logos y colores en [`marca/`](marca/paleta.md).

## Arquitectura

```
Google Sheet madre ──► Apps Script (solo lectura)                       ──► Index.html (ECharts)
                       Code.gs     lectura + "cubo" de agregados + caché + acceso + API
                       Vistas.gs   una función pura por pantalla (reglas de negocio)
                       Rapido.gs   precálculo cada 30 min y una sola llamada al abrir
                       Calidad.gs  auditoría de datos
```

- **Rendimiento:** el cubo y las 10 vistas de los últimos períodos quedan en `CacheService` (trozos de 30.000 caracteres, 6 h).
  Al abrir, una sola llamada (`getInicio`) trae todo y cambiar de pestaña es instantáneo.
- **Seguridad:** backend de solo lectura (`spreadsheets.readonly`), texto siempre por `textContent`, clave opcional validada en el
  servidor con bloqueo tras 10 intentos, y **ningún ID ni clave en el código**: van en Propiedades del script.
- **Demo sin servidor:** `docs/` ejecuta en el navegador **los mismos archivos `.gs`** con un simulador mínimo de Apps Script
  (`tools/gas-shim.js`) y el dataset ficticio. No hay lógica duplicada: lo que ves en la demo es el backend real.

## Estructura

```
apps-script/   código que se pega en Apps Script (Code.gs, Vistas.gs, Rapido.gs, Calidad.gs, Index.html, appsscript.json)
datos/         generar_datos.py (dataset ficticio con semilla fija), demo-datos.json, valtria-hoja-madre.xlsx
tools/         gas-shim.js (simulador de Apps Script) y build-demo.mjs (arma docs/)
docs/          demo estática publicada en GitHub Pages (generada, no editar a mano)
capturas/      imágenes del README y reporte PDF de ejemplo
marca/         logos SVG (oscuro, claro, isotipo), paleta de colores, video de portada 1080p (generado por código) y miniatura para LinkedIn
```

## Probar en local

```bash
python3 datos/generar_datos.py      # opcional: regenera los datos (siempre iguales)
node tools/build-demo.mjs           # arma docs/ desde apps-script/
python3 -m http.server 8080 -d docs # abrir http://localhost:8080
```

## Montarlo con tu propio Google Sheet

1. Sube `datos/valtria-hoja-madre.xlsx` a Google Drive y ábrelo con **Google Sheets** (Archivo > Guardar como Hojas de cálculo de Google). Copia el ID de la URL.
2. En [script.google.com](https://script.google.com) crea un proyecto y pega los archivos de `apps-script/` (con los mismos nombres).
   Para ver `appsscript.json`: Configuración del proyecto > "Mostrar el archivo de manifiesto en el editor".
3. Configuración del proyecto > **Propiedades del script**: `SHEET_ID` = el ID del paso 1. Opcional: `CLAVE_ACCESO` (mín. 6 letras/números).
4. Ejecuta `instalarDisparador()` una vez desde el editor (pide permisos) y luego **Implementar > Nueva implementación > Aplicación web**.

## Reglas de negocio destacadas

- Período de reporte = mes M (gastos, AUM, activos, cuentas). Período comisionado = M-1 (comisiones, ROA, facturación).
- ROA bruta = comisión / AUM × 100. ROA neta = (facturación − neto productores sin mesa − costos de bancos del mes siguiente) / AUM × 100. Los acumulados suman los meses.
- Resultado mensual = facturación(M-1) − gastos(M).
- Recomendaciones: reglas fijas (sin IA) con umbrales en `CFG.RECO` de `Code.gs`; la tabla completa está en CLAUDE.md.
- El detalle completo está en [CLAUDE.md](CLAUDE.md).

## Tecnologías

Google Apps Script (V8) · HTML/CSS/JS sin frameworks · Apache ECharts 5.5 · Python (generador de datos) · Node (build de la demo) · GitHub Pages
