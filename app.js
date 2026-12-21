{
/* Clorinda Ya — lee data/datos.json (generado por scripts/actualizar.py) y dibuja la página. */

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v, d = 2) => v == null || isNaN(v) ? '–' : v.toFixed(d).replace('.', ',');
const firmado = (v, d = 2) => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v), d);
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const dd = n => String(n).padStart(2, '0');
const fechaCorta = d => `${dd(d.getDate())}/${dd(d.getMonth() + 1)}`;
const fechaHora = d => `${fechaCorta(d)} ${dd(d.getHours())}:${dd(d.getMinutes())} h`;
const diaLargo = d => `${DIAS[d.getDay()]} ${fechaCorta(d)}`;
/* Fecha "AAAA-MM-DD" como día local (no UTC) */
const diaLocal = s => { const [a, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d); };
const H = 3600e3;

let D = null, HIST = null;

async function cargar() {
  const t = Date.now();
  const [d, h] = await Promise.all([
    fetch(`data/datos.json?t=${t}`).then(r => r.json()),
    HIST ? HIST : fetch('data/historicos.json').then(r => r.json()).catch(() => null),
  ]);
  D = d; HIST = h;
  dibujar();
}

const fuente = k => D.fuentes[k]?.valor;

/* ---------- datos derivados ---------- */

function serieObservada() {
  const pna = (fuente('pna_serie')?.pilcomayo || []).map(([f, v]) => [new Date(f), v]);
  const ina = (fuente('ina_observado_pilcomayo') || []).map(([f, v]) => [new Date(f), v]);
  // El INA rellena los huecos de Prefectura (su historial publica con días de atraso)
  const todos = [...pna];
  for (const p of ina) if (!pna.some(q => Math.abs(q[0] - p[0]) < 6 * H)) todos.push(p);
  todos.sort((a, b) => a[0] - b[0]);
  return todos;
}

function valorCerca(serie, t, tolerancia = 6 * H) {
  let mejor = null;
  for (const p of serie) if (Math.abs(p[0] - t) <= tolerancia && (!mejor || Math.abs(p[0] - t) < Math.abs(mejor[0] - t))) mejor = p;
  return mejor;
}

/* Cambio en cm por día contra la lectura más cercana a 24 h antes (entre 12 y 36 h) */
function ritmo(serie, fecha, altura) {
  const p = valorCerca(serie, fecha - 24 * H, 12 * H);
  return p ? (altura - p[1]) / ((fecha - p[0]) / (24 * H)) : null;
}

function actual() {
  const fila = (fuente('pna_tabla') || []).find(f => f.id === '490');
  const serie = serieObservada();
  const ult = serie.at(-1);
  // Se usa la lectura más nueva entre la tabla de Prefectura y la serie (Prefectura + INA)
  const a = fila && fila.altura != null && !(ult && ult[0] > new Date(fila.fecha))
    ? { altura: fila.altura, fecha: new Date(fila.fecha), alerta: fila.alerta, evac: fila.evacuacion, origen: 'Prefectura' }
    : { altura: ult?.[1], fecha: ult?.[0], alerta: fila?.alerta ?? 5.35, evac: fila?.evacuacion ?? 6.0, origen: 'INA' };
  a.cambio24 = ritmo(serie, a.fecha, a.altura);
  const hace72 = valorCerca(serie, a.fecha - 72 * H, 12 * H);
  a.cambio72 = hace72 ? (a.altura - hace72[1]) / ((a.fecha - hace72[0]) / (24 * H)) : null;
  return a;
}

function record() {
  const lista = HIST?.maximos_anuales || [];
  const anioActual = String(new Date().getFullYear());
  const previo = lista.filter(x => x.anio !== anioActual).sort((a, b) => b.altura - a.altura)[0];
  return previo || { anio: '1983', altura: 9.22, fecha: '1983-05-30' };
}

function pronostico(k = 'pilcomayo') {
  const p = fuente(`ina_pronostico_${k}`);
  if (!p) return null;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const serie = p.serie.map(([f, i, m, s]) => ({ f: new Date(f), i, m, s })).filter(x => x.f >= hoy);
  const pico = serie.reduce((a, b) => (b.m > (a?.m ?? -1) ? b : a), null);
  return { emitido: new Date(p.emitido), serie, pico };
}

/* ---------- mensaje de WhatsApp ---------- */

/* Último valor y cambio de una estación de la DMH, desde la lectura anterior */
function ultimoDMH(nombre) {
  const dmh = fuente('dmh') || {};
  const s = Object.keys(dmh).sort().filter(f => dmh[f][nombre] != null).map(f => [diaLocal(f), dmh[f][nombre]]);
  if (!s.length) return null;
  const u = s.at(-1), pr = s.at(-2);
  return { alt: u[1], fecha: u[0], cambio: pr ? (u[1] - pr[1]) / Math.max(1, Math.round((u[0] - pr[0]) / (24 * H))) : null };
}

const flecha = c => c == null ? '' : c > 0.005 ? '▲' : c < -0.005 ? '▼' : '=';

/* Formato de WhatsApp: *negrita*, _cursiva_ */
function mensajeWhatsApp(a, r, p) {
  const L = [];
  L.push('🌊 *Río Paraguay en Puerto Pilcomayo (Clorinda)*');
  L.push(`*${fmt(a.altura)} m*${a.fecha ? ` _(${fechaHora(a.fecha)})_` : ''}`);
  if (a.cambio24 != null) L.push(`${flecha(a.cambio24)} ${firmado(a.cambio24 * 100, 0)} cm en las últimas 24 h`);
  L.push(`Evacuación: ${fmt(a.evac)} m · Récord: ${fmt(r.altura)} m (${r.anio})`);

  const est = ['Vallemí', 'Concepción', 'Rosario', 'Asunción'].map(n => [n, ultimoDMH(n)]).filter(x => x[1]);
  if (est.length) {
    const f = est.map(x => x[1].fecha).sort((x, y) => y - x)[0];
    L.push('', `📍 *Tendencia aguas arriba* _(DMH Paraguay, ${fechaCorta(f)})_`);
    for (const [n, e] of est)
      L.push(`• ${n}: *${fmt(e.alt)} m*${e.cambio != null ? ` ${flecha(e.cambio)} ${firmado(e.cambio * 100, 0)} cm/día` : ''}`);
  }

  const prox = (p?.serie || []).filter(x => x.f > new Date()).slice(0, 5);
  if (prox.length) {
    L.push('', '📈 *Pronóstico próximos 5 días*', '_Modelo del INA, puede variar diariamente_');
    for (const x of prox)
      L.push(`• ${diaLargo(x.f)}: *${fmt(x.m)} m*${x.m > r.altura ? ' ⚠️' : ''}`);
    if (prox.some(x => x.m > r.altura)) L.push(`_⚠️ = por encima del récord de ${r.anio}_`);
  }

  L.push('', `🔗 Más info: ${location.href.split('#')[0]}`);
  return L.join('\n');
}

/* ---------- tapa ---------- */

function tapa() {
  const a = actual(), r = record(), p = pronostico();
  $('altura').textContent = fmt(a.altura);
  const tendencia = a.cambio24 == null ? '' : a.cambio24 > 0.02 ? 'crece' : a.cambio24 < -0.02 ? 'baja' : 'estable';

  const e = $('estado');
  if (a.altura >= r.altura) { e.className = 'estado record'; e.textContent = `Por encima del récord de ${r.anio}`; }
  else if (a.altura >= a.evac) { e.className = 'estado'; e.textContent = `Nivel de evacuación (${fmt(a.evac)} m)`; }
  else if (a.altura >= a.alerta) { e.className = 'estado alerta'; e.textContent = `Nivel de alerta (${fmt(a.alerta)} m)`; }
  else { e.className = 'estado normal'; e.textContent = 'Debajo del nivel de alerta'; }
  if (tendencia) e.textContent += ` · ${tendencia}`;

  const partes = [];
  if (a.cambio24 != null) partes.push(`${firmado(a.cambio24 * 100, 0)} cm en las últimas 24 h`);
  if (a.cambio72 != null) partes.push(`promedio ${firmado(a.cambio72 * 100, 0)} cm/día en 3 días`);
  $('cambio').textContent = partes.join(' · ');
  const horas = a.fecha ? (Date.now() - a.fecha) / H : 0;
  $('hora').textContent = a.fecha ? (horas > 6 ? `Atención: la última lectura disponible es de hace ${Math.round(horas)} h. ` : '') + `Lectura ${a.origen === 'INA' ? 'diaria del INA' : 'de Prefectura'} del ${fechaHora(a.fecha)}. ${fmt(a.altura - a.evac)} m sobre evacuación, ${fmt(Math.abs(r.altura - a.altura))} m ${a.altura >= r.altura ? 'sobre' : 'debajo de'}l récord de ${r.anio}.` : '';

  let t;
  if (a.altura >= r.altura) t = `El río Paraguay superó el récord de ${r.anio} en Clorinda`;
  else if (p?.pico && p.pico.m > r.altura) t = `El río sigue creciendo y el modelo del INA prevé superar el récord de ${r.anio}`;
  else if (tendencia === 'crece') t = 'El río Paraguay sigue creciendo en Clorinda';
  else if (tendencia === 'baja') t = 'El río Paraguay empieza a bajar en Clorinda';
  else t = 'El río Paraguay se mantiene en Clorinda';
  $('titular').textContent = t;
  document.title = `${fmt(a.altura)} m · ${t} · Clorinda Ya`;

  const msj = mensajeWhatsApp(a, r, p);
  $('wsp').href = 'https://wa.me/?text=' + encodeURIComponent(msj);
  return { a, r, p };
}

/* ---------- gráfico principal ---------- */

function graficoPrincipal() {
  const svg = $('g-principal');
  const W = svg.clientWidth, Hh = svg.clientHeight;
  if (!W) return;
  const a = actual(), r = record(), p = pronostico();
  const desde = new Date(Date.now() - 30 * 24 * H);
  const obs = serieObservada().filter(x => x[0] >= desde);
  const fin = p?.serie.at(-1)?.f || new Date();
  const vals = [...obs.map(x => x[1]), ...(p?.serie.map(x => x.s ?? x.m) || []), r.altura, a.evac];
  const y0 = Math.floor(Math.min(...obs.map(x => x[1]), a.alerta) - 0.3), y1 = Math.ceil(Math.max(...vals) + 0.2);
  const m = { l: 34, r: 8, t: 12, b: 26 };
  const X = t => m.l + (t - desde) / (fin - desde) * (W - m.l - m.r);
  const Y = v => m.t + (y1 - v) / (y1 - y0) * (Hh - m.t - m.b);
  let s = '';
  for (let v = y0; v <= y1; v++) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ffffff" stroke-opacity=".12"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" fill="#fff" fill-opacity=".7">${v}</text>`;
  const paso = W < 500 ? 10 : 5;
  for (let t = new Date(desde); t <= fin; t = new Date(t.getTime() + paso * 24 * H))
    s += `<text x="${X(t)}" y="${Hh - 6}" text-anchor="middle" fill="#fff" fill-opacity=".7">${fechaCorta(t)}</text>`;
  const umbral = (v, txt, col) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${col}" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${m.l + 6}" y="${Y(v) - 5}" fill="${col}">${esc(txt)}</text>`;
  s += umbral(a.alerta, `Alerta ${fmt(a.alerta)} m`, '#f5b82e');
  s += umbral(a.evac, `Evacuación ${fmt(a.evac)} m`, '#ff8a6b');
  s += umbral(r.altura, `Récord ${r.anio}: ${fmt(r.altura)} m`, '#ff7eb0');
  const ahora = a.fecha || new Date();
  s += `<line x1="${X(ahora)}" x2="${X(ahora)}" y1="${m.t}" y2="${Hh - m.b}" stroke="#fff" stroke-opacity=".35"/>`;
  if (p?.serie.length) {
    const sr = [{ f: ahora, i: a.altura, m: a.altura, s: a.altura }, ...p.serie.filter(x => x.f > ahora)];
    const banda = sr.map(x => `${X(x.f)},${Y(x.s ?? x.m)}`).concat(sr.slice().reverse().map(x => `${X(x.f)},${Y(x.i ?? x.m)}`)).join(' ');
    s += `<polygon points="${banda}" fill="#ff5a36" fill-opacity=".28"/>`;
    s += `<polyline points="${sr.map(x => `${X(x.f)},${Y(x.m)}`).join(' ')}" fill="none" stroke="#ff8a6b" stroke-width="2.5" stroke-dasharray="6 4"/>`;
    const u = sr.at(-1);
    s += `<text x="${X(u.f) - 4}" y="${Y(u.m) - 8}" text-anchor="end" fill="#fff" font-weight="600">Pronóstico ${fmt(u.m)} m</text>`;
  }
  s += `<polyline points="${obs.map(x => `${X(x[0])},${Y(x[1])}`).join(' ')}" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>`;
  s += `<circle cx="${X(ahora)}" cy="${Y(a.altura)}" r="5" fill="#fff"/><text x="${X(ahora) - 10}" y="${Y(a.altura) - 10}" text-anchor="end" fill="#fff" font-weight="600">Hoy ${fmt(a.altura)} m</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  svg.innerHTML = s;
}

/* ---------- pronóstico ---------- */

function seccionPronostico({ a, r, p }) {
  if (!p?.serie.length) { $('pron-texto').textContent = 'El pronóstico del modelo del INA no está disponible en este momento.'; return; }
  const pico = p.pico, ult = p.serie.at(-1);
  const supera = p.serie.find(x => x.m > r.altura);
  $('pron-titulo').textContent = pico.m > a.altura + 0.05
    ? `El modelo del INA prevé que el río siga subiendo hasta ${fmt(pico.m)} m`
    : `El modelo del INA prevé que el río se estabilice o baje`;
  $('pron-texto').textContent =
    `Corrida del modelo del ${fechaHora(p.emitido)} para Puerto Pilcomayo. ` +
    `El valor más alto previsto es ${fmt(pico.m)} m el ${diaLargo(pico.f)} (rango ${fmt(pico.i)} a ${fmt(pico.s)} m). ` +
    (supera ? `Superaría el récord de ${r.anio} (${fmt(r.altura)} m) a partir del ${diaLargo(supera.f)}. ` : '') +
    (ult === pico && pico.m > a.altura ? 'El pronóstico termina todavía en subida: el pico podría llegar después.' : '');
  const lo = Math.floor(Math.min(a.evac, ...p.serie.map(x => x.i ?? x.m)) - 0.5);
  const hi = Math.max(r.altura, ...p.serie.map(x => x.s ?? x.m)) + 0.2;
  const pc = v => Math.max(0, (v - lo) / (hi - lo) * 100);
  $('pron-filas').innerHTML = p.serie.map(x => `
    <div class="fila ${x.m > r.altura ? 'record' : 'destacada'}">
      <span>${diaLargo(x.f)}</span>
      <span class="pista">
        <span class="barra" style="width:${pc(x.m)}%"></span>
        ${x.i != null ? `<span class="rango" style="left:${pc(x.i)}%;width:${pc(x.s) - pc(x.i)}%"></span>` : ''}
        <span class="marca-umbral" style="left:${pc(r.altura)}%;background:var(--record)" title="Récord ${r.anio}"></span>
      </span>
      <span class="val">${fmt(x.m)} m${x.i != null ? `<small>${fmt(x.i)}–${fmt(x.s)}</small>` : ''}</span>
    </div>`).join('') +
    `<p class="nota">La barra corta en cada fila es el rango del INA. La línea vertical marca el récord de ${r.anio} (${fmt(r.altura)} m). La escala empieza en ${lo} m.</p>`;
}

/* ---------- aguas arriba ---------- */

const RECORRIDO = [
  ['Bahía Negra', 'dmh'], ['Fuerte Olimpo', 'dmh'], ['Isla Margarita', 'dmh'], ['Vallemí', 'dmh'],
  ['Concepción', 'dmh'], ['Rosario', 'dmh'], ['Asunción', 'dmh'], ['Villeta', 'dmh'],
  ['490', 'pna', 'Puerto Pilcomayo (Clorinda)', 'pilcomayo'], ['Alberdi', 'dmh'],
  ['510', 'pna', 'Puerto Formosa', 'formosa'], ['Pilar', 'dmh'],
  ['520', 'pna', 'Puerto Bermejo'], ['525', 'pna', 'Las Palmas'], ['530', 'pna', 'Isla del Cerrito'],
];

function mini(serie) {
  if (serie.length < 2) return '';
  const w = 120, h = 28, t0 = serie[0][0], t1 = serie.at(-1)[0];
  const v = serie.map(x => x[1]), lo = Math.min(...v), hi = Math.max(...v) || 1;
  const pts = serie.map(([t, y]) => `${((t - t0) / (t1 - t0 || 1) * (w - 4) + 2).toFixed(1)},${(h - 3 - (y - lo) / (hi - lo || 1) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" style="stroke:var(--rio2)" stroke-width="2"/></svg>`;
}

function aguasArriba() {
  const dmh = fuente('dmh') || {};
  const fechas = Object.keys(dmh).sort();
  const pna = fuente('pna_tabla') || [];
  const pnaSerie = fuente('pna_serie') || {};
  let suben = 0, bajan = 0;
  const filas = RECORRIDO.map(([clave, tipo, nombre, serieK]) => {
    let alt, cambio, cuando, spark = [], origen;
    if (tipo === 'dmh') {
      const s = fechas.filter(f => dmh[f][clave] != null).map(f => [diaLocal(f), dmh[f][clave]]);
      if (!s.length) return '';
      const u = s.at(-1), pr = s.at(-2);
      alt = u[1]; cuando = fechaCorta(u[0]); spark = s.slice(-10);
      if (pr) { const dias = Math.round((u[0] - pr[0]) / (24 * H)); cambio = [u[1] - pr[1], dias === 1 ? '1 día' : `${dias} días`]; }
      origen = `<a href="${esc(dmh[fechas.filter(f => dmh[f][clave] != null).at(-1)]._fuente)}" target="_blank" rel="noopener">DMH ${cuando}</a>`;
      nombre = clave;
    } else {
      const f = pna.find(x => x.id === clave);
      if (!f || f.altura == null) return '';
      alt = f.altura; cuando = fechaHora(new Date(f.fecha));
      const s = (serieK === 'pilcomayo' ? serieObservada() : (pnaSerie[serieK] || []).map(([t, v]) => [new Date(t), v])).filter(x => x[0] > Date.now() - 10 * 24 * H);
      const r = ritmo(s, new Date(f.fecha), alt);
      cambio = r != null ? [r, '24 h'] : f.variacion != null ? [f.variacion, `${f.periodo_h} h`] : null;
      spark = s; origen = `Prefectura ${esc(cuando)}`;
    }
    if (cambio) { if (cambio[0] > 0.005) suben++; else if (cambio[0] < -0.005) bajan++; }
    const cls = !cambio ? '' : cambio[0] > 0.005 ? 'sube' : cambio[0] < -0.005 ? 'baja' : '';
    return `<tr class="${clave === '490' ? 'aqui' : ''}"><td>${esc(nombre)}</td><td class="n">${fmt(alt)} m</td>
      <td class="n ${cls}">${cambio ? `${cambio[0] > 0.005 ? '▲' : cambio[0] < -0.005 ? '▼' : '='} ${firmado(cambio[0] * 100, 0)} cm <small>en ${esc(cambio[1])}</small>` : '–'}</td>
      <td>${mini(spark)}</td><td><small>${origen}</small></td></tr>`;
  }).join('');
  $('arriba').querySelector('tbody').innerHTML = filas;
  $('arriba').classList.add('stack');
  $('arriba-titulo').textContent = suben > bajan
    ? `Aguas arriba el río sigue subiendo en ${suben} de ${suben + bajan} estaciones`
    : bajan > suben ? `Aguas arriba el río ya baja en ${bajan} de ${suben + bajan} estaciones` : 'Qué viene aguas arriba';
}

/* ---------- lluvia ---------- */

function seccionLluvia() {
  const pts = fuente('lluvia') || [];
  const hoy = (() => { const d = new Date(); return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`; })();
  const max = Math.max(30, ...pts.flatMap(p => p.dias.map(d => d.mm || 0)));
  const futuro = pts.reduce((a, p) => a + p.proximos7, 0) / (pts.length || 1);
  const masLluvia = pts.slice().sort((a, b) => b.proximos7 - a.proximos7)[0];
  $('lluvia-titulo').textContent = masLluvia && masLluvia.proximos7 >= 40
    ? `Se esperan lluvias importantes: hasta ${fmt(masLluvia.proximos7, 0)} mm en ${masLluvia.nombre}`
    : futuro < 15 ? 'Se esperan pocas lluvias en la cuenca esta semana' : 'Lluvia en la cuenca';
  $('lluvia-filas').innerHTML = pts.map(p => `
    <div class="lluvia">
      <div><b>${esc(p.nombre)}</b><small>${esc(p.nota)}</small></div>
      <div class="dias">${p.dias.map(d => `<span class="dia ${d.fecha > hoy ? 'futuro' : ''} ${d.fecha === hoy ? 'hoy' : ''}" style="height:${(d.mm || 0) / max * 100}%" title="${esc(fechaCorta(diaLocal(d.fecha)))}: ${fmt(d.mm || 0, 1)} mm${d.fecha >= hoy && d.prob != null ? ` (prob. ${d.prob}%)` : ''}"></span>`).join('')}</div>
      <div class="totales"><span>Últimos 7 días: <b>${fmt(p.ultimos7, 0)} mm</b></span><span>Próximos 7: <b>${fmt(p.proximos7, 0)} mm</b></span></div>
    </div>`).join('');
}

/* ---------- Pilcomayo ---------- */

function graficoPilcomayo() {
  const svg = $('g-pilcomayo'), W = svg.clientWidth, Hh = svg.clientHeight;
  const c = (fuente('caudales') || [])[0];
  if (!W || !c) return;
  const s = c.serie.map(([f, q, med]) => ({ f: diaLocal(f), q, med })).filter(x => x.q != null);
  const t0 = s[0].f, t1 = s.at(-1).f, hi = Math.max(...s.map(x => Math.max(x.q, x.med || 0))) * 1.1;
  const m = { l: 44, r: 8, t: 10, b: 24 };
  const X = t => m.l + (t - t0) / (t1 - t0) * (W - m.l - m.r), Y = v => m.t + (1 - v / hi) * (Hh - m.t - m.b);
  let g = '';
  const pasoY = hi > 1000 ? 500 : hi > 400 ? 100 : 50;
  for (let v = 0; v <= hi; v += pasoY) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" style="stroke:var(--linea)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" style="fill:var(--suave)">${v}</text>`;
  for (let i = 0; i < s.length; i += W < 500 ? 10 : 5) g += `<text x="${X(s[i].f)}" y="${Hh - 6}" text-anchor="middle" style="fill:var(--suave)">${fechaCorta(s[i].f)}</text>`;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  g += `<line x1="${X(hoy)}" x2="${X(hoy)}" y1="${m.t}" y2="${Hh - m.b}" style="stroke:var(--evac)"/><text x="${X(hoy) + 4}" y="${m.t + 12}" style="fill:var(--evac)">hoy</text>`;
  g += `<polyline points="${s.filter(x => x.med != null).map(x => `${X(x.f)},${Y(x.med)}`).join(' ')}" fill="none" style="stroke:var(--suave)" stroke-dasharray="4 4"/>`;
  g += `<polyline points="${s.map(x => `${X(x.f)},${Y(x.q)}`).join(' ')}" fill="none" style="stroke:var(--rio2)" stroke-width="2.5"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  svg.innerHTML = g;
  const h = s.find(x => +x.f === +hoy) || s.at(-1);
  $('pilco-cap').textContent = `${c.nombre}: ${fmt(h.q, 0)} m³/s estimados hoy. Caudal en m³/s; línea punteada: el valor típico del modelo para la fecha. Es un modelo global (GloFAS), no una medición.`;
}

/* ---------- récords ---------- */

function historia({ a, p }) {
  if (!HIST) return;
  const anio = String(new Date().getFullYear());
  const lista = HIST.maximos_anuales.map(x => ({ ...x }));
  let este = lista.find(x => x.anio === anio);
  if (!este) lista.push(este = { anio, altura: a.altura, fecha: '' });
  if (a.altura > este.altura) este.altura = a.altura;
  lista.sort((x, y) => y.altura - x.altura);
  const filas = lista.slice(0, 10);
  if (p?.pico && p.pico.m > a.altura) filas.push({ anio: `${anio} prev.`, altura: p.pico.m, pron: true, fecha: '' });
  const hi = Math.max(...filas.map(x => x.altura)) + 0.2, lo = 6;
  const pos = lista.indexOf(este) + 1;
  $('hist-titulo').textContent = pos === 1 ? `Esta es la crecida más alta registrada desde ${HIST.desde}` : `Esta crecida ya es la ${pos}ª más alta desde ${HIST.desde}`;
  $('hist-filas').innerHTML = filas.map(x => `
    <div class="fila ${x.anio === anio || x.pron ? 'destacada' : ''}">
      <span>${esc(x.pron ? 'Modelo INA' : x.anio)}</span>
      <span class="pista"><span class="barra" style="width:${(x.altura - lo) / (hi - lo) * 100}%;${x.pron ? 'opacity:.5' : ''}"></span></span>
      <span class="val">${fmt(x.altura)} m${x.fecha ? `<small>${esc(fechaCorta(diaLocal(x.fecha)))}</small>` : x.anio === anio ? '<small>hoy</small>' : ''}</span>
    </div>`).join('');
  $('hist-nota').textContent = `Máximo de cada año en la escala de Puerto Pilcomayo. Fuente: ${HIST.fuente}. La escala de las barras empieza en ${lo} m. Puede haber crecidas anteriores a 1910 o lecturas faltantes que no figuran.`;
}

/* ---------- fuentes ---------- */

const FUENTES = [
  ['pna_tabla', 'Prefectura Naval Argentina — alturas de los ríos', 'https://contenidosweb.prefecturanaval.gob.ar/alturas/'],
  ['ina_observado_pilcomayo', 'INA — Alerta hidrológico Cuenca del Plata (reporte diario y observaciones)', 'https://alerta.ina.gob.ar/a5/diario/reporte_diario'],
  ['ina_pronostico_pilcomayo', 'INA — pronóstico del modelo para Puerto Pilcomayo (JSON de su sistema de datos; puede variar diariamente)', 'https://alerta.ina.gob.ar/a5/sim/calibrados/312/corridas/last?estacion_id=55&var_id=2&includeProno=true'],
  ['dmh', 'DMH Paraguay — niveles del río Paraguay', 'https://www.meteorologia.gov.py/'],
  ['lluvia', 'Open-Meteo — pronóstico de lluvia', 'https://open-meteo.com/'],
  ['caudales', 'Open-Meteo / GloFAS (Copernicus) — caudal modelado', 'https://open-meteo.com/en/docs/flood-api'],
];

function fuentes() {
  $('lista-fuentes').innerHTML = FUENTES.map(([k, n, u]) => {
    const o = D.fuentes[k]?.obtenido;
    return `<li><a href="${u}" target="_blank" rel="noopener">${esc(n)}</a>${o ? ` <small>· consultado ${esc(fechaHora(new Date(o)))}</small>` : ''}</li>`;
  }).join('');
  const g = new Date(D.generado);
  const viejo = Date.now() - g > 3 * H;
  $('generado').innerHTML = (viejo ? `<span class="aviso-error">Atención: los datos tienen más de 3 horas. Revisá las fuentes oficiales.</span><br>` : '') +
    `Datos recolectados el ${esc(fechaHora(g))}. La página se actualiza sola cada 10 minutos.` +
    (D.errores?.length ? ` Fuentes que fallaron en la última consulta (se muestra su último dato bueno): ${esc(D.errores.map(e => e.split(':')[0]).join(', '))}.` : '');
}

function dibujar() {
  const ctx = tapa();
  graficoPrincipal();
  seccionPronostico(ctx);
  aguasArriba();
  seccionLluvia();
  graficoPilcomayo();
  historia(ctx);
  fuentes();
}

const ro = new ResizeObserver(() => { if (D) { graficoPrincipal(); graficoPilcomayo(); } });
ro.observe($('g-principal'));
ro.observe($('g-pilcomayo'));

/* La tabla apilada en celulares usa el encabezado de cada columna como rótulo */
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(document.body, { childList: true, subtree: true });

cargar().catch(e => { $('titular').textContent = 'No se pudieron cargar los datos. Revisá las fuentes oficiales al pie.'; console.error(e); });
setInterval(() => cargar().catch(console.error), 10 * 60e3);
}
