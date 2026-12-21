# Clorinda Ya

Monitoreo comunitario del río Paraguay en Clorinda (Formosa): altura actual en Puerto Pilcomayo, pronóstico del modelo del INA, niveles aguas arriba y lluvia en la cuenca, en una sola página pensada para el celular y para compartir por WhatsApp.

**No reemplaza a las autoridades.** Ante una evacuación, seguir a Defensa Civil y al Municipio.

## Cómo funciona

```
scripts/actualizar.py  ──(cada 30 min, GitHub Actions)──>  data/datos.json  ──>  index.html + app.js
```

- `scripts/actualizar.py` consulta las fuentes y escribe `data/datos.json`. Si una fuente falla, conserva su último dato bueno y lo anota en `errores`. Solo usa la biblioteca estándar de Python.
- La página es estática (HTML, CSS y JS sin compilar), lee `data/datos.json` y se refresca sola cada 10 minutos.
- Prefectura descarta las conexiones desde GitHub Actions, así que se la consulta a través de un puente en Cloudflare Workers (`worker/`, plan gratuito): https://pna.clorinda-ya.workers.dev/. Solo trae las páginas de alturas de Prefectura y las guarda en caché 5 minutos. Si el puente falla, el recolector intenta la conexión directa, y si eso también falla conserva el último dato bueno.
- `data/pna_historial.json` y `data/dmh_historial.json` se van acumulando con cada corrida, porque la Prefectura publica su historial con días de atraso y la DMH publica un parte por día.
- `data/historicos.json` guarda los máximos anuales desde 1910. Se regenera a mano con `python3 scripts/actualizar.py --historicos`.

## Fuentes

| Fuente | Qué aporta | Acceso |
|---|---|---|
| [Prefectura Naval](https://contenidosweb.prefecturanaval.gob.ar/alturas/) | Altura cada 3 h en Pto. Pilcomayo, Formosa, Bermejo, Las Palmas, Isla del Cerrito, con umbrales de alerta y evacuación | Scraping de HTML (sin CORS) |
| [INA, API a5](https://alerta.ina.gob.ar/a5/) | Pronóstico a 9 días con rango del modelo `tabprono_paraguay` (calibrado 312), observaciones diarias y la serie histórica desde 1910 | JSON público, con CORS |
| [DMH Paraguay](https://www.meteorologia.gov.py/) | Niveles aguas arriba: Vallemí, Concepción, Rosario, Asunción, Villeta, Alberdi, Pilar e Isla Margarita | API de WordPress (los posts diarios "Niveles del río Paraguay") |
| [Open-Meteo](https://open-meteo.com/) | Lluvia de los últimos 7 días y pronóstico a 7 días en 8 puntos de la cuenca | JSON, sin clave |
| [Open-Meteo Flood / GloFAS](https://open-meteo.com/en/docs/flood-api) | Caudal modelado del río Pilcomayo (no hay escalas oficiales con datos recientes) | JSON, sin clave |

Sobre el pronóstico: no figura en los boletines públicos del INA (el reporte diario solo dice "aguas altas" y la tabla de pronósticos en PDF cubre solo el Paraná). Sale del sistema de datos del INA, así que la página lo presenta como "pronóstico del modelo del INA, publicado en su sistema de datos. Esta información puede variar diariamente", con link al JSON.

Endpoints útiles del INA:

- Estaciones: `/a5/obs/puntual/estaciones?rio=PARAGUAY&format=json`
- Observaciones: `/a5/obs/puntual/series/55/observaciones?timestart=2026-12-01&timeend=2026-12-31`
- Pronóstico: `/a5/sim/calibrados/312/corridas/last?estacion_id=55&var_id=2&includeProno=true`

## Estadísticas

Visitas y clics con [GoatCounter](https://www.goatcounter.com/), sin cookies. Panel: https://clorinda-ya.goatcounter.com

- `compartir-whatsapp`: clics en el botón de WhatsApp.
- `instagram`: clics en el link del pie.

Para contar otro botón, agregale `data-goatcounter-click="nombre"`. GoatCounter no cuenta las visitas desde `localhost`.

## Probar en tu computadora

```sh
python3 scripts/actualizar.py
python3 -m http.server 8000
# abrir http://localhost:8000
```

## Publicarlo gratis (GitHub Pages)

1. Crear un repositorio en GitHub y subir esta carpeta.
2. En **Settings → Pages**, elegir "Deploy from a branch", rama `main`, carpeta `/ (root)`.
3. En **Settings → Actions → General → Workflow permissions**, marcar "Read and write permissions".
4. En la pestaña **Actions**, correr "Actualizar datos" una vez a mano. Después corre sola cada 30 minutos.

La dirección queda como `https://<usuario>.github.io/<repositorio>/`. También sirve Netlify, Vercel o Cloudflare Pages: cualquier hosting estático.

Para modificar el puente: `cd worker && npx wrangler deploy` (requiere `npx wrangler login` con la cuenta de Cloudflare dueña de `clorinda-ya.workers.dev`).

Nota: GitHub pausa los workflows programados de un repositorio sin actividad durante 60 días. Mientras la crecida esté activa, los commits de datos lo mantienen vivo.
