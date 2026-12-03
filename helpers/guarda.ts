/**
 * Guarda de solo-develop, con lista blanca positiva: cada URL debe ser https, sin usuario,
 * contraseña ni puerto, y su host tiene que estar exactamente en la lista de develop.
 * Cualquier otro host (producción, un typo, una IP, localhost) aborta antes de hacer peticiones.
 *
 * No depende de nada más para que el config, helpers/api.ts y el globalSetup la puedan usar
 * antes de cualquier fetch. Los mensajes solo dicen el nombre de la variable y el host,
 * nunca la URL completa (podría traer credenciales).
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

function bloquear(nombre: UrlDevelop, motivo: string): never {
  throw new Error(
    `Bloqueado: ${nombre} ${motivo}. Este repo solo corre contra develop ` +
      `(permitido: ${HOSTS_DEVELOP[nombre].join(', ')}). No se hizo ninguna petición.`,
  );
}

/** Devuelve la URL si apunta a develop; si no, lanza un error claro. */
export function exigirDevelop(nombre: UrlDevelop, url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    bloquear(nombre, 'no es una URL válida');
  }
  if (u.protocol !== 'https:') bloquear(nombre, `usa ${u.protocol} en vez de https:`);
  if (u.username || u.password) bloquear(nombre, 'trae usuario o contraseña en la URL');
  if (u.port) bloquear(nombre, `trae un puerto (${u.port})`);
  if (!HOSTS_DEVELOP[nombre].includes(u.hostname)) bloquear(nombre, `apunta a ${u.hostname}, que no está en la lista blanca`);
  return url;
}

/** Lee la variable de entorno (vacía o sin definir = la URL de develop) y la valida. */
export function urlDevelop(nombre: UrlDevelop): string {
  return exigirDevelop(nombre, process.env[nombre] || URLS_DEVELOP[nombre]);
}
