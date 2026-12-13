#!/usr/bin/env python3
"""
Valtria Capital — Generador del dataset 100 % ficticio del tablero.

Crea las pestañas del Sheet madre (Clientes, Trades, Facturacion, Gastos, Aums, Activos, Config)
con nombres, ids, códigos de activos y montos inventados. Semilla fija: siempre genera lo mismo.

Salidas:
  datos/demo-datos.json          -> lo usa tools/build-demo.mjs para la demo estática (docs/)
  datos/valtria-hoja-madre.xlsx  -> para subir a Google Drive y abrir como Google Sheets (opcional)

Uso:  python3 datos/generar_datos.py   (requiere openpyxl solo para el .xlsx)
"""
import json, math, random, os, datetime as dt

SEMILLA = 20261213
DESDE = (2024, 6)            # primer mes con datos (= HIST_PESADO_DESDE)
HASTA = (2026, 11)           # último período de reporte (Gastos, AUM, Activos)
PUBLICADO = '2026-11'

R = random.Random(SEMILLA)
OUT = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------- helpers de meses
def meses(d, h):
    y, m = d
    out = []
    while (y, m) <= h:
        out.append((y, m))
        m += 1
        if m > 12: y, m = y + 1, 1
    return out

def add_m(ym, k):
    t = ym[0] * 12 + ym[1] - 1 + k
    return (t // 12, t % 12 + 1)

def f1(ym):            # primer día del mes en texto ISO
    return '%04d-%02d-01' % ym

def dia(ym, d):
    return '%04d-%02d-%02d' % (ym[0], ym[1], d)

MESES = meses(DESDE, HASTA)                 # 30 meses: Gastos, Aums, Activos
MESES_COM = meses(DESDE, add_m(HASTA, -1))  # 29 meses: Trades y Facturación (período comisionado = M-1)


# ---------------------------------------------------------------- catálogos ficticios
PRODUCTORES = [  # nombre, payout, peso de cartera, actividad
    ('LUCÍA ARRANZ', .55, 1.6, 1.15), ('JAVIER MOLINA', .50, 1.5, 1.0), ('MARTA ECHEVERRÍA', .52, 1.3, 1.1),
    ('DIEGO SALCEDO', .48, 1.2, .95), ('ELENA BARRIOS', .50, 1.0, 1.25), ('PABLO URRUTIA', .45, 1.0, .85),
    ('IRENE CASTAÑO', .50, .9, 1.0), ('SERGIO VILLALBA', .42, .8, .9), ('NURIA OLMEDO', .47, .7, 1.05),
    ('ÁLVARO REDONDO', .40, .6, .8), ('CARMEN IBARRA', .45, .5, 1.2), ('TOMÁS GALINDO', .38, .4, .7),
]
MESA = 'MESA CENTRAL'
NOMBRES = ['Ana', 'Luis', 'María', 'Jorge', 'Laura', 'Carlos', 'Sofía', 'Andrés', 'Paula', 'Raúl', 'Cristina', 'Héctor',
           'Beatriz', 'Óscar', 'Rocío', 'Fernando', 'Silvia', 'Manuel', 'Clara', 'Ignacio', 'Pilar', 'Rubén', 'Alicia', 'Gonzalo',
           'Teresa', 'Víctor', 'Inés', 'Adrián', 'Lorena', 'Mario', 'Eva', 'Hugo', 'Marina', 'Iván', 'Noelia', 'Julián']
APELLIDOS = ['Aguado', 'Benítez', 'Cabello', 'Dorado', 'Escobar', 'Ferrán', 'Gallardo', 'Herrero', 'Iglesias', 'Jurado',
             'Lozano', 'Montero', 'Nieto', 'Ortega', 'Pastor', 'Quesada', 'Rivas', 'Soler', 'Toledo', 'Valero', 'Zamora',
             'Calvo', 'Prieto', 'Mora', 'Vidal', 'Crespo', 'Peña', 'Soto', 'Marín', 'Rojas', 'Caballero', 'Arenas']
EMPRESAS = ['Inversiones %s SL', 'Patrimonial %s SL', 'Grupo %s Holding SA', '%s Family Office SL', 'Cartera %s SICAV']
TOPONIMOS = ['Almenara', 'Berrocal', 'Cierzo', 'Duero', 'Encinar', 'Fontanar', 'Garona', 'Hontanar', 'Lezama', 'Moncayo',
             'Navalón', 'Oroel', 'Peñalara', 'Riaño', 'Sabinar', 'Tormes', 'Urbión', 'Valdeón']

def nombre_cliente():
    if R.random() < .18:
        return R.choice(EMPRESAS) % R.choice(TOPONIMOS)
    return '%s %s %s' % (R.choice(NOMBRES), R.choice(APELLIDOS), R.choice(APELLIDOS))

ALNUM = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
def codigo(pref, n):
    return pref + ''.join(R.choice(ALNUM) for _ in range(n))

# Activos: tipo, tipo de fondo (familia), descripción
FAMILIAS = ['ATLAS FUNDS', 'BOREAL AM', 'CIERZO GLOBAL', 'DUERO INVEST', 'EBRO CAPITAL', 'FARO RENTA', 'GALENA FUNDS', 'HELIOS AM']
EMISORES = ['ALDEBARAN ROBOTICS', 'BRUMA ENERGY', 'CASTOR LOGISTICS', 'DELFOS HEALTH', 'EOLO RENEWABLES', 'FENIX MATERIALS',
            'GAIA FOODS', 'HYDRA SEMICONDUCTOR', 'ICARO AEROSPACE', 'JANO PAYMENTS', 'KRONOS SOFTWARE', 'LIRA MEDIA']
ESTRATEGIAS = ['GLOBAL BOND', 'EURO EQUITY', 'SHORT DURATION', 'MULTI ASSET', 'US GROWTH', 'EMERGING DEBT', 'INCOME PLUS', 'GLOBAL SMALL CAP']
MIX = {'Cash': .09, 'Mfunds Open-end': .34, 'Equity': .21, 'Fixed Income': .21, 'ETF': .11, 'Structured Notes': .04}


def catalogo_activos():
    act = [{'tipo': 'Cash', 'fam': '', 'desc': d, 'w': w} for d, w in (('EUR CASH ACCOUNT', 3), ('USD CASH ACCOUNT', 2), ('MONEY MARKET SWEEP', 1))]
    for fam in FAMILIAS:
        for est in R.sample(ESTRATEGIAS, R.randint(2, 4)):
            act.append({'tipo': 'Mfunds Open-end', 'fam': fam, 'desc': '%s %s FUND CL %s' % (fam.split()[0], est, R.choice('AIR')), 'w': R.uniform(.4, 2.2) * (1.6 if fam in ('ATLAS FUNDS', 'BOREAL AM') else 1)})
    for e in EMISORES:
        act.append({'tipo': 'Equity', 'fam': '', 'desc': e + ' INC', 'w': R.uniform(.5, 2)})
    for k in range(8):
        act.append({'tipo': 'Fixed Income', 'fam': 'TBILL', 'desc': 'TREASURY BILL SERIE %02d' % (k + 1), 'w': R.uniform(.8, 1.4)})
    for e in R.sample(EMISORES, 7):
        act.append({'tipo': 'Fixed Income', 'fam': '', 'desc': '%s %s%% BOND 20%d' % (e, R.choice(['3,25', '4,10', '4,75', '5,00']), R.randint(28, 34)), 'w': R.uniform(.5, 1.5)})
    for n in ['GLOBAL EQUITY ETF', 'EURO STOXX TRACKER', 'WORLD BOND ETF', 'GOLD MINERS ETF', 'US TECH ETF']:
        act.append({'tipo': 'ETF', 'fam': '', 'desc': 'VALTRIX ' + n, 'w': R.uniform(.6, 2)})
    for k in range(3):
        act.append({'tipo': 'Structured Notes', 'fam': '', 'desc': 'AUTOCALL NOTE BASKET %d' % (k + 1), 'w': 1})
    for a in act:
        a['cusip'] = codigo('Z', 8)           # 9 caracteres, prefijo Z: no corresponde a ningún CUSIP real
        a['isin'] = 'ZZ' + codigo('', 9) + str(R.randint(0, 9))   # "ZZ" no es un código de país ISO
    return act


# ---------------------------------------------------------------- clientes
def generar_clientes():
    cli = []
    pesos = [p[2] for p in PRODUCTORES]
    def alta(y, m):
        return dia((y, m), R.randint(1, 28))
    n = 0
    def nuevo(fecha, prod=None, banco=None):
        nonlocal n
        n += 1
        p = prod or (MESA if R.random() < .07 else R.choices(PRODUCTORES, weights=pesos)[0][0])
        b = banco or R.choices(['ALFA', 'BETA', 'GAMMA'], weights=[58, 40, 2])[0]
        c = {'id': 'VC-%05d' % (10000 + n), 'nombre': nombre_cliente(), 'prod': p, 'banco': b, 'fecha': fecha}
        cli.append(c)
        return c
    # cartera inicial (altas 2018-2024)
    for _ in range(235):
        y = R.choice([2018, 2019, 2020, 2021, 2022, 2023, 2023, 2024])
        m = R.randint(1, 5 if y == 2024 else 12)
        nuevo(alta(y, m))
    # altas mensuales (más en primavera y otoño; crecimiento comercial en 2026)
    for ym in MESES:
        base = 4 + (1.5 if ym[0] == 2026 else 0) + (1.5 if ym[1] in (3, 4, 10, 11) else 0) - (2 if ym[1] == 8 else 0)
        for _ in range(max(1, int(R.gauss(base, 1.4)))):
            nuevo(alta(*ym))
    # cuentas que no son de cliente: internas y DVP
    for _ in range(3): nuevo(alta(2020, R.randint(1, 12)), 'INTERNOS', 'ALFA')
    for _ in range(5): nuevo(R.choice([alta(2021, R.randint(1, 12)), '']), 'N/A - DVP', 'BETA - DVP')
    # errores de carga a propósito (los detecta la página "Auditoría de datos")
    errores = R.sample([c for c in cli if c['prod'] not in ('INTERNOS', 'N/A - DVP', MESA) and c['fecha'] < '2024'], 6)
    errores[0]['prod'] = ''                      # cliente sin productor -> "(EN BLANCO)"
    errores[1]['prod'] = ''
    errores[2]['fecha'] = ''                     # cliente sin fecha de alta
    errores[3]['prod'] = 'JAVIER MOLNA'          # error de ortografía en el productor
    errores[4]['banco'] = ''                     # cliente sin banco
    dup = dict(errores[5]); dup['nombre'] = nombre_cliente()
    cli.append(dup)                              # Id_cliente repetido
    return cli


# ---------------------------------------------------------------- simulación mensual
def generar():
    activos = catalogo_activos()
    clientes = generar_clientes()
    unicos = {}
    for c in clientes: unicos.setdefault(c['id'], c)
    payout = {p[0]: p[1] for p in PRODUCTORES}
    activ = {p[0]: p[3] for p in PRODUCTORES}

    # AUM inicial y perfil de cada cuenta
    est = {}
    for c in unicos.values():
        est[c['id']] = {'aum': R.lognormvariate(math.log(520000), .85) * (3 if c['prod'] == 'INTERNOS' else 1),
                        'act': R.uniform(.3, 1.8), 'baja': None}
    # algunas cuentas cierran durante el período
    for c in R.sample(list(unicos.values()), 14):
        est[c['id']]['baja'] = R.choice(MESES[6:])

    aums, trades, fact, gastos, activos_rows = [], [], [], [], []
    com_mes = {}     # (ym, banco) -> comisiones
    neto_mes = {}    # ym -> neto productor sin mesa
    aum_total = {}
    id_fantasma = 'VC-99001'                     # AUM sin ficha en Clientes (error de carga a propósito)
    trade_fantasma = 'VC-99002'                  # operación sin ficha en Clientes
    mercado = 1.0
    nt = 0

    for i, ym in enumerate(MESES):
        mercado *= 1 + R.gauss(.004, .02)
        if ym == (2025, 4): mercado *= .955      # corrección de mercado ficticia
        tot = 0.0
        for c in unicos.values():
            e = est[c['id']]
            if c['fecha'] and c['fecha'][:7] > '%04d-%02d' % ym: continue      # aún no es cliente
            if e['baja'] and ym >= e['baja']:
                if ym == e['baja']: aums.append([c['id'], 0, f1(ym)])
                continue
            nueva = c['fecha'][:7] == '%04d-%02d' % ym if c['fecha'] else False
            if nueva and R.random() < .25: continue                               # alta sin fondear todavía
            flujo = R.gauss(.0005, .018)
            e['aum'] = max(0.0, e['aum'] * (1 + flujo) * (mercado / e.get('m', mercado)))
            e['m'] = mercado
            v = round(e['aum'], 2)
            aums.append([c['id'], v, f1(ym)])
            tot += v
        aums.append([id_fantasma, round(R.uniform(80000, 120000), 2), f1(ym)])
        aum_total[ym] = tot

        # ---- trades del período comisionado ym
        if ym <= MESES_COM[-1]:
            estac = {1: 1.15, 3: 1.1, 7: .9, 8: .7, 11: 1.12, 12: .9}.get(ym[1], 1.0)
            crec = 1 + .005 * i
            for c in unicos.values():
                e = est[c['id']]
                if c['fecha'] and c['fecha'][:7] > '%04d-%02d' % ym: continue
                if e['baja'] and ym >= e['baja']: continue
                if c['prod'] == 'INTERNOS': continue
                lam = .75 * e['act'] * estac * crec * activ.get(c['prod'], 1.0)
                k = 0
                while R.random() < lam / (k + 1) and k < 6:
                    k += 1
                for _ in range(k):
                    a = R.choice(activos[3:])
                    bancot = {'ALFA': 'ALFA', 'BETA': 'BETA', 'GAMMA': 'GAMMA', 'BETA - DVP': 'BETA - DVP', '': 'ALFA'}[c['banco']]
                    comision = round(max(20.0, e['aum'] * R.uniform(.00025, .0011)), 2)
                    mesa = c['prod'] == MESA or R.random() < .08
                    prod_t = MESA if mesa else (c['prod'] or '')
                    if c['prod'] == 'N/A - DVP': prod_t = 'N/A - DVP'
                    po = 0.0 if mesa or prod_t in ('', 'N/A - DVP') else payout.get(prod_t, payout.get('JAVIER MOLINA'))
                    costo_trade = round(comision * .04 + 2, 2)
                    neto = round((comision - costo_trade) * po, 2)
                    nt += 1
                    trades.append(['T%06d' % nt, dia(ym, R.randint(1, 28)), c['id'], bancot, a['cusip'], R.randint(5, 900) * 10,
                                   comision, costo_trade, prod_t, po, neto, f1(ym), round(neto + costo_trade, 2)])
                    if bancot in ('ALFA', 'BETA'):
                        com_mes[(ym, bancot)] = com_mes.get((ym, bancot), 0) + comision
                    if not mesa:
                        neto_mes[ym] = neto_mes.get(ym, 0) + neto
            if ym[1] in (2, 6, 10):
                nt += 1
                trades.append(['T%06d' % nt, dia(ym, 15), trade_fantasma, 'ALFA', activos[5]['cusip'], 100, 55.0, 4.2, MESA, 0, 0, f1(ym), 4.2])
            # ---- facturación del período ym (lo que liquidan los bancos)
            for b in ('ALFA', 'BETA'):
                share = .58 if b == 'ALFA' else .42
                v = com_mes.get((ym, b), 0) * R.uniform(.95, .99) + tot * share * .000055
                fact.append([b, round(v, 2), f1(ym)])
            fact.append(['FONDO PROPIO', round(R.uniform(5500, 11000), 2), f1(ym)])

        # ---- gastos del mes ym (se pagan los productores y bancos del mes anterior)
        ant = add_m(ym, -1)
        infl = 1 + .028 * (i / 12)
        fijos = [('Alquiler oficina', 'Estructura', 9400), ('Sueldos y cargas sociales', 'Personal', 74000 + (5000 if i >= 18 else 0)),
                 ('Software y licencias', 'Tecnología', 4700), ('Datos de mercado', 'Tecnología', 6100), ('Seguros', 'Estructura', 1150),
                 ('Asesoría legal y contable', 'Estructura', 3200), ('Suministros y comunicaciones', 'Estructura', 1350)]
        for con, cat, v in fijos:
            gastos.append([dia(ym, 5), con, 'Fijo', cat, round(v * infl * R.uniform(.98, 1.03), 2)])
        if ant in neto_mes:
            gastos.append([dia(ym, 10), 'Pago a productores ' + '%02d/%04d' % (ant[1], ant[0]), 'Fijo', 'Productores', round(neto_mes[ant], 2)])
        else:
            gastos.append([dia(ym, 10), 'Pago a productores', 'Fijo', 'Productores', round(R.uniform(70000, 80000), 2)])
        for b, nom in (('ALFA', 'Costo Alfa'), ('BETA', 'Costo Beta')):
            base = com_mes.get((ant, b), 110000 if b == 'ALFA' else 80000)
            gastos.append([dia(ym, 12), nom, 'Fijo', 'Costos operativos', round(base * R.uniform(.055, .065), 2)])
        if ym[1] in (3, 9):  # concepto con sufijo: NO entra en "costos de bancos" (regla exacta)
            gastos.append([dia(ym, 20), 'Costo Alfa ajuste', 'Eventual', 'Costos operativos', round(R.uniform(600, 1400), 2)])
        eventuales = [('Viajes y representación', 'Comercial', 2500), ('Eventos con clientes', 'Comercial', 6000), ('Mantenimiento', 'Estructura', 1400),
                      ('Formación', 'Personal', 1800), ('Marketing digital', 'Comercial', 2200)]
        for con, cat, v in eventuales:
            if R.random() < .55:
                gastos.append([dia(ym, R.randint(1, 28)), con, 'Eventual', cat, round(v * R.uniform(.5, 1.6), 2)])
        if ym in ((2025, 1), (2025, 12), (2026, 7)):
            gastos.append([dia(ym, 18), {1: 'Renovación de equipos', 12: 'Gratificación anual', 7: 'Auditoría externa'}[ym[1]], 'Eventual',
                           'Personal' if ym[1] == 12 else 'Estructura', round(R.uniform(38000, 52000), 2)])

        # ---- activos del mes ym: reparte el AUM total por tipo y activo
        drift = {t: w * (1 + R.gauss(0, .04)) for t, w in MIX.items()}
        s = sum(drift.values())
        for t in MIX:
            lista = [a for a in activos if a['tipo'] == t]
            ws = [a['w'] * R.uniform(.9, 1.1) for a in lista]
            sw = sum(ws)
            for a, w in zip(lista, ws):
                tipo = a['tipo']
                if tipo == 'Equity' and a is lista[-1]: tipo = 'equity'   # tipo en minúscula: el backend lo normaliza
                activos_rows.append([a['cusip'], a['isin'], a['desc'], round(tot * drift[t] / s * w / sw, 2), tipo, a['fam'], f1(ym)])

    clientes_rows = [[c['id'], c['nombre'], c['prod'], c['banco'], c['fecha']] for c in clientes]
    R.shuffle(clientes_rows)
    return {
        'Clientes': {'cols': ['Id_cliente', 'Nombre', 'Productor', 'Banco', 'Fecha'], 'rows': clientes_rows},
        'Trades': {'cols': ['Id_trade', 'Fecha', 'Id_cliente', 'Banco', 'CUSIP', 'Cantidad', 'Comision', 'Costo Trade', 'Productor',
                            'Payout Productor', 'Neto Productor', 'Periodo', 'Costo Bruto'], 'rows': trades},
        'Facturacion': {'cols': ['Banco', 'Valor', 'Periodo'], 'rows': fact},
        'Gastos': {'cols': ['Fecha', 'Concepto', 'Tipo', 'Categoria', 'Valor'], 'rows': gastos},
        'Aums': {'cols': ['Id_cliente', 'Valor', 'Fecha'], 'rows': aums},
        'Activos': {'cols': ['CUSIP', 'ISIN', 'Descripcion', 'Valor', 'Tipo', 'Tipo de Fondo', 'Periodo'], 'rows': activos_rows},
        'Config': {'cols': ['Clave', 'Valor'], 'rows': [['Período publicado', PUBLICADO]]},
    }


FECHAS = {'Fecha', 'Periodo'}

def a_xlsx(datos, ruta):
    from openpyxl import Workbook
    wb = Workbook(); wb.remove(wb.active)
    for nombre, t in datos.items():
        ws = wb.create_sheet(nombre)
        if nombre == 'Config':          # la pestaña Config no lleva encabezado: A = clave, B = valor
            for r in t['rows']: ws.append(r)
            continue
        ws.append(t['cols'])
        idx = [i for i, c in enumerate(t['cols']) if c in FECHAS]
        for r in t['rows']:
            r = list(r)
            for i in idx:
                r[i] = dt.date.fromisoformat(r[i]) if r[i] else None
            ws.append(r)
        for i in idx:
            col = ws.cell(row=1, column=i + 1).column_letter
            for c in ws[col][1:]: c.number_format = 'yyyy-mm-dd'
    wb.save(ruta)


if __name__ == '__main__':
    datos = generar()
    with open(os.path.join(OUT, 'demo-datos.json'), 'w', encoding='utf-8') as f:
        json.dump({'generado': '2026-12-13', 'semilla': SEMILLA, 'tablas': datos}, f, ensure_ascii=False, separators=(',', ':'))
    try:
        a_xlsx(datos, os.path.join(OUT, 'valtria-hoja-madre.xlsx'))
    except ImportError:
        print('openpyxl no instalado: se omite el .xlsx')
    for k, t in datos.items():
        print('%-12s %6d filas' % (k, len(t['rows'])))
