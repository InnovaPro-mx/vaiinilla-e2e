/**
 * Guarda de solo-develop con lista blanca positiva (VSEC-07).
 *
 * - Cada URL de entorno (LANDING_URL, STAFF_URL, API_URL) tiene que ser https, sin usuario,
 *   contraseña ni puerto, y su host tiene que estar EXACTAMENTE en la lista de develop.
 *   El host se compara ya normalizado por `new URL` (minúsculas), así que `API.VAIINILLA.APP`
 *   o `Dev.Vaiinilla.App.` no se cuelan por mayúsculas ni por punto final.
 * - Toda petición `fetch` de los helpers y de las pruebas pasa por `fetchDevelop`, que revisa el
 *   host antes de mandar nada y sigue las redirecciones a mano, revisando cada destino.
 *
 * No depende de nada más para que el config, helpers/api.ts y el globalSetup la usen antes de
 * cualquier petición. Los mensajes solo dicen el nombre de la variable y el host, nunca la URL
 * completa (podría traer credenciales o tokens).
 */
export type UrlDevelop = 'LANDING_URL' | 'STAFF_URL' | 'API_URL';

export const HOSTS_DEVELOP: Record<UrlDevelop, readonly string[]> = {
  LANDING_URL: ['sand-user.vaiinilla.app'],
  STAFF_URL: ['dev.vaiinilla.app'],
  API_URL: ['vaiinillaback-development.up.railway.app'],
};

export const URLS_DEVELOP: Record<UrlDevelop, string> = {
  LANDING_URL: 'https://sand-user.vaiinilla.app',
  STAFF_URL: 'https://dev.vaiinilla.app',
  API_URL: 'https://vaiinillaback-development.up.railway.app/api/v1',
};

/** Hosts externos a los que las pruebas sí pueden pegar: solo el login de Firebase (proyecto de develop). */
export const HOSTS_EXTERNOS: readonly string[] = ['identitytoolkit.googleapis.com'];

/** Todos los hosts a los que `fetchDevelop` deja mandar peticiones. */
export const HOSTS_PERMITIDOS: ReadonlySet<string> = new Set([...Object.values(HOSTS_DEVELOP).flat(), ...HOSTS_EXTERNOS]);

const MAX_REDIRECCIONES = 5;

function bloquear(nombre: string, motivo: string, permitidos: Iterable<string>): never {
  throw new Error(
    `Bloqueado: ${nombre} ${motivo}. Este repo solo corre contra develop ` +
      `(permitido: ${[...permitidos].join(', ')}). No se hizo ninguna petición.`,
  );
}

/** Revisa forma y host de una URL contra una lista; lanza si no cumple. */
function revisar(nombre: string, url: string | URL, permitidos: Iterable<string>): URL {
  let u: URL;
  try {
    u = new URL(String(url));
  } catch {
    bloquear(nombre, 'no es una URL válida', permitidos);
  }
  if (u.protocol !== 'https:') bloquear(nombre, `usa ${u.protocol} en vez de https:`, permitidos);
  if (u.username || u.password) bloquear(nombre, 'trae usuario o contraseña en la URL', permitidos);
  if (u.port) bloquear(nombre, `trae un puerto (${u.port})`, permitidos);
  if (![...permitidos].includes(u.hostname)) bloquear(nombre, `apunta a ${u.hostname}, que no está en la lista blanca`, permitidos);
  return u;
}

/** Devuelve la URL si apunta al host de develop de esa variable; si no, lanza un error claro. */
export function exigirDevelop(nombre: UrlDevelop, url: string): string {
  revisar(nombre, url, HOSTS_DEVELOP[nombre]);
  return url;
}

/** Lee la variable de entorno (vacía o sin definir = la URL de develop) y la valida. */
export function urlDevelop(nombre: UrlDevelop): string {
  return exigirDevelop(nombre, process.env[nombre] || URLS_DEVELOP[nombre]);
}

/** Lanza si la URL no va a un host permitido (develop o el login de Firebase). */
export function exigirHostPermitido(url: string | URL): URL {
  return revisar('la petición', url, HOSTS_PERMITIDOS);
}

/** Dice si la URL va a un host permitido, sin lanzar. */
export function esHostPermitido(url: string | URL): boolean {
  try {
    exigirHostPermitido(url);
    return true;
  } catch {
    return false;
  }
}

function urlDe(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Crea un `fetch` que solo manda peticiones a hosts de la lista blanca. Las redirecciones se
 * siguen a mano (hasta 5) y cada destino se revisa antes de pedirlo, así un 30x no saca la
 * petición de develop. `base` existe para probar la guarda sin red.
 */
export function crearFetchDevelop(base: typeof fetch = (...a) => globalThis.fetch(...a)): typeof fetch {
  return async function fetchDevelop(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    let url = exigirHostPermitido(urlDe(input)).href;
    let opts: RequestInit = { ...init, redirect: 'manual' };
    let req: string | URL | Request = input instanceof Request ? input : url;
    for (let saltos = 0; ; saltos++) {
      const r = await base(req, opts);
      const destino = r.headers.get('location');
      if (r.status < 300 || r.status > 399 || !destino || init?.redirect === 'manual') return r;
      if (init?.redirect === 'error') throw new TypeError('fetchDevelop: redirección con redirect=error');
      if (saltos >= MAX_REDIRECCIONES) throw new Error(`fetchDevelop: más de ${MAX_REDIRECCIONES} redirecciones`);
      const siguiente = exigirHostPermitido(new URL(destino, url));
      // Como fetch: al cambiar de origen no se manda la cabecera Authorization.
      if (siguiente.origin !== new URL(url).origin && opts.headers) {
        const h = new Headers(opts.headers);
        h.delete('authorization');
        opts = { ...opts, headers: h };
      }
      url = siguiente.href;
      // 303, y 301/302 tras un POST, pasan a GET sin cuerpo (como hace fetch).
      const metodo = (opts.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && metodo === 'POST')) {
        opts = { ...opts, method: 'GET', body: undefined };
      }
      req = url;
    }
  };
}

/** `fetch` con la lista blanca de develop. Úsalo en lugar de `fetch` en helpers y pruebas. */
export const fetchDevelop = crearFetchDevelop();
