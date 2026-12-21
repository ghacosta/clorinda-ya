#!/usr/bin/env python3
"""Recolector de datos para Clorinda Ya.

Junta en data/datos.json:
  - Prefectura Naval (PNA): alturas cada 3 h del río Paraguay y el historial de 30 días.
  - INA (API a5): pronóstico oficial a 9 días y observaciones diarias.
  - DMH Paraguay: niveles aguas arriba (Bahía Negra ... Pilar), desde sus posts diarios.
  - Open-Meteo: lluvia de los últimos 7 días y pronóstico a 7 días en la cuenca,
    y caudal modelado (GloFAS) del río Pilcomayo.

Si una fuente falla, se conserva el último dato bueno de esa fuente.
Solo usa la biblioteca estándar de Python.

Uso:
  python3 scripts/actualizar.py               # actualiza data/datos.json
  python3 scripts/actualizar.py --historicos  # recalcula data/historicos.json (lento)
"""

import html
import os
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DATOS = RAIZ / "data" / "datos.json"
HISTORICOS = RAIZ / "data" / "historicos.json"
DMH_HIST = RAIZ / "data" / "dmh_historial.json"
PNA_ACUM = RAIZ / "data" / "pna_historial.json"

ARG = timezone(timedelta(hours=-3))
UA = "ClorindaYa/1.0 (monitoreo comunitario del rio Paraguay)"

PNA = "https://contenidosweb.prefecturanaval.gob.ar/alturas/"
# Puente en Cloudflare (worker/worker.js): Prefectura bloquea a GitHub Actions
PNA_PUENTE = os.environ.get("PNA_PUENTE", "https://pna.clorinda-ya.workers.dev/")
INA = "https://alerta.ina.gob.ar/a5"
DMH = "https://www.meteorologia.gov.py/wp-json/wp/v2/posts"

# Estaciones de la PNA que se siguen (id de la página de Prefectura -> clave)
PNA_HISTORIAL = {"490": "pilcomayo", "510": "formosa"}

# Estaciones INA con pronóstico (calibrado 312, altura)
INA_PRONO = {"pilcomayo": 55, "formosa": 57}

# Puntos de lluvia en la cuenca, de aguas arriba hacia Clorinda
PUNTOS_LLUVIA = [
    ("Pantanal (Corumbá, BR)", -19.01, -57.65, "Cabecera del río Paraguay. Su efecto tarda semanas."),
    ("Bahía Negra (PY)", -20.23, -58.16, "Alto Paraguay."),
    ("Vallemí (PY)", -22.16, -57.95, "Desembocadura del río Apa."),
    ("Pedro Juan Caballero (PY)", -22.55, -55.73, "Cuencas del Aquidabán e Ypané, que vierten al Paraguay."),
    ("Concepción (PY)", -23.41, -57.43, "Paraguay medio."),
    ("Chaco central (Mcal. Estigarribia, PY)", -22.03, -60.62, "Cuenca media del Pilcomayo."),
    ("Villamontes (BO)", -21.26, -63.47, "Pilcomayo alto."),
    ("Clorinda (AR)", -25.28, -57.72, "Lluvia local: anega barrios aunque el río no suba."),
]

# Caudal modelado GloFAS para el río Pilcomayo
PUNTOS_CAUDAL = [
    ("Pilcomayo en Misión La Paz (AR/PY/BO)", -22.38, -62.52),
]


def log(*a):
    print(*a, file=sys.stderr)


def bajar(url, intentos=3, timeout=40):
    ultimo = None
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001
            ultimo = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"{url}: {ultimo}")


def bajar_json(url, **kw):
    return json.loads(bajar(url, **kw))


def num(txt):
    txt = (txt or "").strip().replace(",", ".")
    try:
        return float(txt)
    except ValueError:
        return None


def texto(celda):
    return html.unescape(re.sub(r"<[^>]+>", "", celda)).strip()


MESES = {m: i + 1 for i, m in enumerate(
    ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"])}


def fecha_pna(s):
    """'21/DEC/26 - 0900' -> ISO con -03:00."""
    m = re.match(r"(\d{2})/([A-Z]{3})/(\d{2})\s*-\s*(\d{2})(\d{2})", s.strip())
    if not m:
        return None
    d, mes, a, h, mi = m.groups()
    return datetime(2000 + int(a), MESES[mes], int(d), int(h), int(mi), tzinfo=ARG).isoformat()


# ---------------------------------------------------------------- Prefectura

# Prefectura no responde a algunos datacenters: se prueba el puente y después
# la conexión directa, fallando rápido en cada uno
PNA_INTENTOS, PNA_TIMEOUT = 2, 20


def bajar_pna(consulta=""):
    errores = []
    # El puente a veces falla por DNS (error 1016 de Cloudflare): se reintenta más
    for base, intentos in ((PNA_PUENTE, 4), (PNA, PNA_INTENTOS)):
        if not base:
            continue
        try:
            return bajar(base + consulta, intentos=intentos, timeout=PNA_TIMEOUT)
        except Exception as e:  # noqa: BLE001
            errores.append(str(e))
    raise RuntimeError(" | ".join(errores))


def pna_tabla():
    t = bajar_pna()
    filas = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", t, flags=re.S):
        celdas = [texto(c) for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, flags=re.S)]
        if len(celdas) < 12 or celdas[1] != "PARAGUAY":
            continue
        ident = re.search(r"id=(\d+)", tr)
        filas.append({
            "id": ident.group(1) if ident else None,
            "puerto": celdas[0].title(),
            "altura": num(celdas[2]),
            "variacion": num(celdas[3]),
            "periodo_h": num(celdas[4]),
            "fecha": fecha_pna(celdas[5]),
            "estado": celdas[6],
            "anterior": num(celdas[8]),
            "fecha_anterior": fecha_pna(celdas[9]),
            "alerta": num(celdas[10]),
            "evacuacion": num(celdas[11]),
        })
    if not filas:
        raise RuntimeError("la tabla de Prefectura no trajo filas del río Paraguay")
    return filas


def pna_historial(ident, dias=30):
    t = bajar_pna(f"?page=historico&tiempo={dias}&id={ident}")
    serie = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", t, flags=re.S):
        c = [texto(x) for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)]
        m = re.search(r"(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})", c[0]) if len(c) >= 2 else None
        v = num(c[1].replace("Mts", "")) if m else None
        if v is None:
            continue
        f = datetime.fromisoformat(f"{m.group(1)}T{m.group(2)}").replace(tzinfo=ARG)
        serie.append([f.isoformat(), v])
    serie.sort()
    return serie


# ----------------------------------------------------------------------- INA

def ina_pronostico(estacion, cal=312, var=2):
    d = bajar_json(f"{INA}/sim/calibrados/{cal}/corridas/last?estacion_id={estacion}&var_id={var}&includeProno=true")
    filas = defaultdict(dict)
    for p in d["series"][0]["pronosticos"]:
        filas[p["timestart"]][p["qualifier"]] = round(p["valor"], 2)
    return {
        "emitido": d["forecast_date"],
        "serie": [[t, v.get("inferior"), v.get("main"), v.get("superior")] for t, v in sorted(filas.items())],
    }


def ina_observado(serie_id, dias=60):
    hoy = datetime.now(ARG).date()
    q = urllib.parse.urlencode({
        "timestart": (hoy - timedelta(days=dias)).isoformat(),
        "timeend": (hoy + timedelta(days=1)).isoformat(),
        "format": "json",
    })
    d = bajar_json(f"{INA}/obs/puntual/series/{serie_id}/observaciones?{q}")
    return sorted([o["timestart"], o["valor"]] for o in d if o["valor"] is not None)


# ----------------------------------------------------------------------- DMH

RE_NIVEL = re.compile(r"([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚáéíóúñ ]+?)\s*\((\d+(?:[.,]\d+)?)\s*m\)")
RE_ACT = re.compile(r"Actualizaci[oó]n:?\s*(\d{2})/(\d{2})/(\d{4})")


def dmh_posts():
    q = urllib.parse.urlencode({
        "search": "niveles del rio paraguay", "per_page": 20,
        "_fields": "date,modified,title,content,link",
    })
    posts = bajar_json(f"{DMH}?{q}")
    lecturas = {}
    for p in posts:
        titulo = html.unescape(p["title"]["rendered"])
        if "NIVELES DEL R" not in titulo.upper():
            continue
        cuerpo = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", p["content"]["rendered"])))
        m = RE_ACT.search(cuerpo) or RE_ACT.search(titulo)
        fecha = f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else p["date"][:10]
        niveles = {}
        for nombre, valor in RE_NIVEL.findall(cuerpo):
            nombre = nombre.strip()
            nombre = re.sub(r"^(y|e|Desastre|Cr[ií]tico|Nivel de \w+|Nivel \w+)\s+", "", nombre).strip()
            niveles[nombre] = num(valor)
        if niveles:
            lecturas.setdefault(fecha, {}).update(niveles)
            lecturas[fecha]["_fuente"] = p["link"]
    return lecturas


# ---------------------------------------------------------------- Open-Meteo

def lluvia():
    q = urllib.parse.urlencode({
        "latitude": ",".join(str(p[1]) for p in PUNTOS_LLUVIA),
        "longitude": ",".join(str(p[2]) for p in PUNTOS_LLUVIA),
        "daily": "precipitation_sum,precipitation_probability_max",
        "past_days": 7, "forecast_days": 7,
        "timezone": "America/Argentina/Buenos_Aires",
    })
    d = bajar_json(f"https://api.open-meteo.com/v1/forecast?{q}")
    if isinstance(d, dict):
        d = [d]
    hoy = datetime.now(ARG).date().isoformat()
    salida = []
    for (nombre, lat, lon, nota), r in zip(PUNTOS_LLUVIA, d):
        dias = list(zip(r["daily"]["time"], r["daily"]["precipitation_sum"],
                        r["daily"]["precipitation_probability_max"]))
        pasado = sum(x[1] or 0 for x in dias if x[0] < hoy)
        futuro = sum(x[1] or 0 for x in dias if x[0] >= hoy)
        salida.append({
            "nombre": nombre, "lat": lat, "lon": lon, "nota": nota,
            "ultimos7": round(pasado, 1), "proximos7": round(futuro, 1),
            "dias": [{"fecha": f, "mm": mm, "prob": pr} for f, mm, pr in dias],
        })
    return salida


def caudales():
    q = urllib.parse.urlencode({
        "latitude": ",".join(str(p[1]) for p in PUNTOS_CAUDAL),
        "longitude": ",".join(str(p[2]) for p in PUNTOS_CAUDAL),
        "daily": "river_discharge,river_discharge_median,river_discharge_max",
        "past_days": 30, "forecast_days": 15,
    })
    d = bajar_json(f"https://flood-api.open-meteo.com/v1/flood?{q}")
    if isinstance(d, dict):
        d = [d]
    return [{
        "nombre": nombre,
        "serie": [list(x) for x in zip(r["daily"]["time"], r["daily"]["river_discharge"],
                                       r["daily"]["river_discharge_median"], r["daily"]["river_discharge_max"])],
    } for (nombre, _, _), r in zip(PUNTOS_CAUDAL, d)]


# --------------------------------------------------------------- históricos

def calcular_historicos():
    d = bajar_json(f"{INA}/obs/puntual/series/55/observaciones?timestart=1900-01-01&timeend=2100-01-01&format=json",
                   timeout=180)
    maximos = {}
    for o in d:
        v, a = o["valor"], o["timestart"][:4]
        if v is not None and v > maximos.get(a, (-99, ""))[0]:
            maximos[a] = (v, o["timestart"][:10])
    top = sorted(maximos.items(), key=lambda x: -x[1][0])[:10]
    salida = {
        "estacion": "Puerto Pilcomayo",
        "desde": min(maximos),
        "fuente": "INA, serie 55 (escala de Prefectura), registros desde 1910",
        "calculado": datetime.now(ARG).isoformat(timespec="minutes"),
        "maximos_anuales": [{"anio": a, "altura": v, "fecha": f} for a, (v, f) in top],
    }
    HISTORICOS.write_text(json.dumps(salida, ensure_ascii=False, indent=1))
    log("historicos.json listo:", top[:3])


# --------------------------------------------------------------------- main

def paso(nombre, fn, previo, errores):
    try:
        r = fn()
        log(f"ok  {nombre}")
        return r, datetime.now(ARG).isoformat(timespec="minutes")
    except Exception as e:  # noqa: BLE001
        log(f"ERR {nombre}: {e}")
        errores.append(f"{nombre}: {e}")
        return previo.get("valor"), previo.get("obtenido")


def main():
    if "--historicos" in sys.argv:
        calcular_historicos()
        return

    viejo = json.loads(DATOS.read_text()) if DATOS.exists() else {}
    fuentes_viejas = viejo.get("fuentes", {})
    errores = []
    fuentes = {}

    def correr(clave, fn):
        valor, obtenido = paso(clave, fn, fuentes_viejas.get(clave, {}), errores)
        fuentes[clave] = {"valor": valor, "obtenido": obtenido}

    correr("pna_tabla", pna_tabla)
    pna_ok = not any(e.startswith("pna_tabla") for e in errores)
    for ident, clave in PNA_HISTORIAL.items():
        if pna_ok:
            correr(f"pna_historial_{clave}", lambda i=ident: pna_historial(i))
        else:
            fuentes[f"pna_historial_{clave}"] = fuentes_viejas.get(f"pna_historial_{clave}", {"valor": None, "obtenido": None})
    for clave, est in INA_PRONO.items():
        correr(f"ina_pronostico_{clave}", lambda e=est: ina_pronostico(e))
    correr("ina_observado_pilcomayo", lambda: ina_observado(55))
    correr("lluvia", lluvia)
    correr("caudales", caudales)

    # Lecturas propias: cada corrida guarda la lectura actual (la PNA publica
    # su historial con días de atraso)
    acum = json.loads(PNA_ACUM.read_text()) if PNA_ACUM.exists() else {}
    for fila in fuentes["pna_tabla"]["valor"] or []:
        clave = PNA_HISTORIAL.get(fila["id"])
        if not clave:
            continue
        serie = dict(map(tuple, acum.get(clave, [])))
        for f, v in ((fila["fecha"], fila["altura"]), (fila["fecha_anterior"], fila["anterior"])):
            if f and v is not None:
                serie[f] = v
        for f, v in fuentes.get(f"pna_historial_{clave}", {}).get("valor") or []:
            serie.setdefault(f, v)
        corte = (datetime.now(ARG) - timedelta(days=60)).isoformat()
        acum[clave] = sorted([f, v] for f, v in serie.items() if f >= corte)
    PNA_ACUM.write_text(json.dumps(acum, separators=(",", ":")))
    fuentes["pna_serie"] = {"valor": acum, "obtenido": datetime.now(ARG).isoformat(timespec="minutes")}

    # DMH: se acumula el historial porque la DMH publica un post por día
    hist = json.loads(DMH_HIST.read_text()) if DMH_HIST.exists() else {}
    try:
        for fecha, niveles in dmh_posts().items():
            hist.setdefault(fecha, {}).update(niveles)
        DMH_HIST.write_text(json.dumps(dict(sorted(hist.items())), ensure_ascii=False, indent=1))
        log("ok  dmh")
        fuentes["dmh"] = {"valor": hist, "obtenido": datetime.now(ARG).isoformat(timespec="minutes")}
    except Exception as e:  # noqa: BLE001
        log(f"ERR dmh: {e}")
        errores.append(f"dmh: {e}")
        fuentes["dmh"] = {"valor": hist, "obtenido": fuentes_viejas.get("dmh", {}).get("obtenido")}

    salida = {
        "generado": datetime.now(ARG).isoformat(timespec="minutes"),
        "errores": errores,
        "fuentes": fuentes,
    }
    DATOS.parent.mkdir(exist_ok=True)
    DATOS.write_text(json.dumps(salida, ensure_ascii=False, separators=(",", ":")))
    log(f"datos.json escrito ({DATOS.stat().st_size // 1024} KB), {len(errores)} errores")


if __name__ == "__main__":
    main()
