/*
 * Puente hacia Prefectura Naval para Clorinda Ya.
 *
 * Prefectura descarta las conexiones desde GitHub Actions (Azure), pero sí
 * responde a Cloudflare. Este Worker trae SOLO las páginas de alturas que usa
 * scripts/actualizar.py y las guarda en caché 5 minutos, para que a Prefectura
 * le llegue como mucho una consulta cada 5 minutos por página.
 *
 *   /                                  -> /alturas/  (tabla principal)
 *   /?page=historico&tiempo=30&id=490  -> historial de una estación
 */
const ORIGEN = "https://contenidosweb.prefecturanaval.gob.ar/alturas/";
const CACHE_S = 300;

export default {
  async fetch(req, env, ctx) {
    if (req.method !== "GET") return new Response("Solo GET", { status: 405 });
    const u = new URL(req.url);
    if (u.pathname !== "/") return new Response("No encontrado", { status: 404 });

    // Solo se aceptan los parámetros que usa el recolector, con valores numéricos
    const p = u.searchParams;
    let destino = ORIGEN;
    if (p.has("page")) {
      const tiempo = p.get("tiempo"), id = p.get("id");
      if (p.get("page") !== "historico" || !/^\d{1,3}$/.test(tiempo ?? "") || !/^\d{1,4}$/.test(id ?? ""))
        return new Response("Parámetros no válidos", { status: 400 });
      destino = `${ORIGEN}?page=historico&tiempo=${tiempo}&id=${id}`;
    }

    const cache = caches.default;
    const clave = new Request(destino);
    const guardado = await cache.match(clave);
    if (guardado) return guardado;

    const r = await fetch(destino, { headers: { "User-Agent": "ClorindaYa/1.0 (monitoreo comunitario del rio Paraguay)" } });
    const resp = new Response(r.body, {
      status: r.status,
      headers: {
        "Content-Type": r.headers.get("Content-Type") || "text/html; charset=utf-8",
        "Cache-Control": `public, max-age=${CACHE_S}`,
        "Access-Control-Allow-Origin": "*",
      },
    });
    if (r.ok) ctx.waitUntil(cache.put(clave, resp.clone()));
    return resp;
  },
};
