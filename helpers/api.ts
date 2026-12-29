import { randomUUID } from 'node:crypto';
import { STAFF_URL } from '../playwright.config';
import { CUENTAS, PASSWORD, Rol } from './app';
import { esHostPermitido, fetchDevelop, urlDevelop } from './guarda';

// Solo develop, con lista blanca: si API_URL no es el host de develop, este import ya lanza.
// Todas las peticiones de aquí pasan por fetchDevelop (helpers/guarda.ts).
export const API_URL = urlDevelop('API_URL');
export const NEGOCIO_PRUEBA = process.env.QA_NEGOCIO_SLUG ?? 'usagi-pruebas';

let apiKeyCache: string | undefined;
/** La llave web de Firebase es pública (va en el bundle de develop); la leemos de ahí para no versionarla. */
async function firebaseKey(): Promise<string> {
  if (process.env.FIREBASE_WEB_API_KEY) return process.env.FIREBASE_WEB_API_KEY;
  if (apiKeyCache) return apiKeyCache;
  const html = await (await fetchDevelop(STAFF_URL)).text();
  const pend = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);
  const vistos = new Set<string>();
  while (pend.length && vistos.size < 60) {
    const u = new URL(pend.shift()!, STAFF_URL).href;
    if (vistos.has(u)) continue;
    // Solo se leen scripts del panel de develop; uno de otro host (CDN, terceros) se salta.
    if (!esHostPermitido(u)) continue;
    vistos.add(u);
    const js = await (await fetchDevelop(u)).text();
    const k = js.match(/AIza[0-9A-Za-z_-]{35}/);
    if (k) return (apiKeyCache = k[0]);
    for (const m of js.matchAll(/["'`](?:\.\/|\/assets\/)?([\w.-]+\.js)["'`]/g)) pend.push('/assets/' + m[1]);
  }
  throw new Error('No encontré la llave web de Firebase en el bundle de develop');
}

export async function firebaseIdToken(email: string, password = PASSWORD!): Promise<string> {
  const key = await firebaseKey();
  const r = await fetchDevelop(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: STAFF_URL + '/' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`Firebase login falló: ${j?.error?.message}`);
  return j.idToken;
}

export type Resp = { status: number; data: any; error: any };

export class Api {
  constructor(public token: string, public rol: string, public establecimientoId: string) {}

  async call(method: string, path: string, body?: unknown, idem = true): Promise<Resp> {
    const h: Record<string, string> = { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' };
    if (idem && method !== 'GET') h['Idempotency-Key'] = randomUUID();
    const r = await fetchDevelop(API_URL + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    let j: any = {};
    try { j = await r.json(); } catch { /* sin cuerpo */ }
    return { status: r.status, data: j?.data, error: j?.error };
  }
  get(p: string) { return this.call('GET', p); }
  post(p: string, b: unknown = {}) { return this.call('POST', p, b); }
  patch(p: string, b: unknown) { return this.call('PATCH', p, b); }
}

/** Login de staff contra la API de develop, siempre en el negocio de prueba. */
const ROL_API: Record<Rol, string> = { admin: 'admin', caja: 'cajero', cocina: 'cocina' };
export async function apiStaff(rol: Rol): Promise<Api> {
  return apiStaffCon(CUENTAS[rol]!, PASSWORD!, NEGOCIO_PRUEBA, ROL_API[rol]);
}

const ACCESOS_REINTENTOS = 3;
const ACCESOS_ESPERA_MAX_MS = 65_000;

/** Segundos de un `Retry-After` (número o fecha HTTP); null si falta o no se entiende. */
export function segundosRetryAfter(valor: string | null): number | null {
  if (!valor) return null;
  const n = Number(valor);
  if (Number.isFinite(n) && n >= 0) return n;
  const t = Date.parse(valor);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}

/**
 * Lee `GET /sesiones/accesos`. Ante un 429 reintenta respetando `Retry-After` (con tope de espera y de
 * intentos). Cualquier respuesta no 2xx lanza un error con el status, el código y el `Retry-After` reales:
 * nunca se confunde con «no tiene acceso».
 */
export async function leerAccesos(h: Record<string, string>): Promise<any> {
  for (let intento = 1; ; intento++) {
    const r = await fetchDevelop(`${API_URL}/sesiones/accesos`, { headers: h });
    let j: any = {};
    try { j = await r.json(); } catch { /* sin cuerpo */ }
    if (r.ok) return j;
    const retryRaw = r.headers.get('retry-after');
    const espera = segundosRetryAfter(retryRaw);
    if (r.status === 429 && intento < ACCESOS_REINTENTOS && espera !== null && espera * 1000 <= ACCESOS_ESPERA_MAX_MS) {
      await new Promise((ok) => setTimeout(ok, Math.max(espera, 1) * 1000));
      continue;
    }
    throw new Error(`GET /sesiones/accesos respondió ${r.status} ${j?.error?.code ?? ''} (Retry-After: ${retryRaw ?? 'no vino'}; intento ${intento} de ${ACCESOS_REINTENTOS})`.replace(/\s+/g, ' '));
  }
}

/** Login de cualquier cuenta de staff en un negocio (slug) y rol API dados. Solo develop. */
export async function apiStaffCon(email: string, password: string, slug: string, rolApi: string): Promise<Api> {
  const idToken = await firebaseIdToken(email, password);
  const h = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };
  const acc = await leerAccesos(h);
  const lista: any[] = acc?.data ?? [];
  const delNegocio = lista.filter((a) => (a.establecimiento?.slug ?? '') === slug || JSON.stringify(a).includes(`"${slug}"`));
  const m = delNegocio.find((a) => a.rol === rolApi) ?? delNegocio[0];
  if (!m) throw new Error(`${rolApi} no tiene acceso a ${slug}`);
  const rol = rolApi;
  const r = await fetchDevelop(`${API_URL}/sesiones/contexto`, { method: 'POST', headers: h, body: JSON.stringify({ membresia_id: m.membresia_id ?? m.id }) });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`contexto ${rol}: ${r.status} ${j?.error?.code}`);
  const d = j.data;
  return new Api(d.access_token, d.rol ?? d.contexto?.rol ?? rol, d.contexto?.establecimiento_id ?? d.establecimiento_id ?? m.establecimiento_id);
}

/** Un producto de cocina y uno de barra/caja, disponibles y sin opciones obligatorias. */
export async function productosMixtos(api: Api) {
  const { data } = await api.get('/catalogo');
  const ok = (p: any) => p.disponible && !p.archivado && !(p.grupos_opcion ?? []).some((g: any) => (g.min_selecciones ?? 0) > 0);
  const cocina = data.productos.find((p: any) => ok(p) && p.estacion_preparacion === 'cocina' && !p.dias_preparacion);
  const barra = data.productos.find((p: any) => ok(p) && p.estacion_preparacion === 'caja' && !p.dias_preparacion);
  if (!cocina || !barra) throw new Error('usagi-pruebas sin productos de cocina y caja disponibles');
  return { cocina, barra };
}

/** Avanza un pedido releyendo la versión actual. */
export async function transicion(api: Api, id: string, estado: string, extra: Record<string, unknown> = {}) {
  const actual = await api.get(`/pedidos/${id}`);
  return api.post(`/pedidos/${id}/transiciones`, { estado_objetivo: estado, version_esperada: actual.data.version, ...extra });
}

export async function cancelar(api: Api, id: string) {
  const actual = await api.get(`/pedidos/${id}`);
  if (!actual.data || ['cancelado', 'entregado'].includes(actual.data.estado)) return actual;
  return api.post(`/pedidos/${id}/cancelaciones`, { version_esperada: actual.data.version, motivo: 'e2e limpieza' });
}

/**
 * Cierra la sesión de caja activa del negocio de prueba, si hay una. Cuenta como monto final el
 * efectivo esperado (o el fondo inicial) para no dejar diferencia en el corte. Nunca manda
 * `forzar`: si el backend no deja cerrar (por ejemplo, cuentas abiertas) lanza el error tal cual.
 * Devuelve la sesión que cerró, o null si no había ninguna abierta.
 */
export async function cerrarCajaActiva(admin: Api): Promise<any | null> {
  const activa = await admin.get('/sesiones-caja/activa');
  if (activa.status !== 200) throw new Error(`No pude leer la sesión de caja activa: ${activa.status} ${JSON.stringify(activa.error)}`);
  const s = activa.data;
  if (!s?.id) return null;
  const monto = Number(s.efectivo_esperado ?? s.monto_inicial).toFixed(2);
  const r = await admin.post(`/sesiones-caja/${s.id}/cerrar`, { monto_final: monto });
  if (r.status !== 200) {
    throw new Error(`No se pudo cerrar la caja ${s.id} (monto_final ${monto}): ${r.status} ${r.error?.code ?? ''} ${r.error?.message ?? ''} ${JSON.stringify(r.error?.details ?? '')}`);
  }
  return r.data;
}

/** Abre una sesión de caja con ese fondo solo si no hay una activa. Devuelve si la abrió y la sesión activa. */
export async function abrirCajaSiFalta(caja: Api, montoInicial = '500.00'): Promise<{ abierta: boolean; sesion: any }> {
  const activa = await caja.get('/sesiones-caja/activa');
  if (activa.status !== 200) throw new Error(`No pude leer la sesión de caja activa: ${activa.status} ${JSON.stringify(activa.error)}`);
  if (activa.data?.id) return { abierta: false, sesion: activa.data };
  const r = await caja.post('/sesiones-caja', { monto_inicial: montoInicial });
  if (r.status !== 201) throw new Error(`No se pudo abrir la caja: ${r.status} ${r.error?.code ?? ''} ${r.error?.message ?? ''}`);
  return { abierta: true, sesion: r.data };
}

export const CLIENTE_EMAIL = process.env.QA_CLIENTE_EMAIL;
export const CLIENTE_PASSWORD = process.env.QA_CLIENTE_PASSWORD;

/** Cliente verificado en el negocio de prueba (contexto-cliente). */
export async function apiCliente(): Promise<Api> {
  const idToken = await firebaseIdToken(CLIENTE_EMAIL!, CLIENTE_PASSWORD!);
  const r = await fetchDevelop(`${API_URL}/sesiones/contexto-cliente`, {
    method: 'POST', headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({ establecimiento_slug: NEGOCIO_PRUEBA }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`contexto-cliente: ${r.status} ${j?.error?.code} ${JSON.stringify(j?.error?.details ?? '')}`);
  return new Api(j.data.access_token, 'cliente', j.data.contexto?.establecimiento_id);
}

/**
 * Busca la devolución de un pedido sin depender del tope de filas del listado (el back corta en 200).
 * Pide `pedido_id` (filtro del back, VB-DEV-LIST-01) con `estado=todas` y además recorre páginas con
 * `limit`/`offset`; compara siempre por `pedido_id`, así que si el back ignora un parámetro no da falso positivo.
 * Devuelve la devolución (o null) y qué se vio, para armar un mensaje de falla útil.
 */
export async function buscarDevolucionDePedido(caja: Api, pedidoId: string, estado = 'todas') {
  const limit = 200;
  const maxPaginas = 50;
  let status = 0;
  let vistas = 0;
  let paginas = 0;
  let primeraAnterior: string | undefined;
  let offsetIgnorado = false;
  for (let offset = 0, i = 0; i < maxPaginas; i++, offset += limit) {
    const r = await caja.get(`/devoluciones?pedido_id=${encodeURIComponent(pedidoId)}&estado=${estado}&limit=${limit}&offset=${offset}`);
    status = r.status;
    paginas++;
    if (r.status !== 200 || !Array.isArray(r.data)) return { devolucion: null, status, vistas, paginas, offsetIgnorado, error: r.error };
    const hallada = r.data.find((d: any) => d.pedido_id === pedidoId);
    if (hallada) return { devolucion: hallada, status, vistas: vistas + r.data.length, paginas, offsetIgnorado, error: null };
    const primera = r.data[0]?.id;
    if (paginas > 1 && primera === primeraAnterior) { offsetIgnorado = true; break; } // el back ignora offset: página repetida
    vistas += r.data.length;
    if (r.data.length < limit) break; // última página
    primeraAnterior = primera;
  }
  return { devolucion: null, status, vistas, paginas, offsetIgnorado, error: null };
}

/** Texto para un mensaje de falla de buscarDevolucionDePedido. */
export function resumenBusqueda(b: Awaited<ReturnType<typeof buscarDevolucionDePedido>>) {
  return `GET /devoluciones respondió ${b.status}, ${b.vistas} filas distintas vistas en ${b.paginas} página(s)${b.offsetIgnorado ? ', el back ignora offset y pedido_id (falta VB-DEV-LIST-01)' : ''}${b.error ? ' ' + JSON.stringify(b.error) : ''}`;
}
