import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import { crearFetchDevelop, esHostPermitido, exigirDevelop, exigirHostPermitido } from '../../helpers/guarda';

// VSEC-07: la guarda de solo-develop es una lista blanca. Estas pruebas no hacen peticiones de red.

test('acepta solo los hosts de develop, en cualquier mayúscula', () => {
  expect(exigirDevelop('API_URL', 'https://vaiinillaback-development.up.railway.app/api/v1')).toBeTruthy();
  expect(exigirDevelop('STAFF_URL', 'https://DEV.Vaiinilla.APP')).toBeTruthy();
  expect(exigirDevelop('LANDING_URL', 'https://sand-user.vaiinilla.app/')).toBeTruthy();
});

test('bloquea producción, mayúsculas, sufijos falsos, http, puertos, credenciales e IPs', () => {
  const malos: [Parameters<typeof exigirDevelop>[0], string][] = [
    ['API_URL', 'https://vaiinillaback-production.up.railway.app/api/v1'],
    ['API_URL', 'https://VAIINILLABACK-PRODUCTION.up.railway.app/api/v1'],
    ['API_URL', 'https://API.VAIINILLA.APP/api/v1'],
    ['API_URL', 'https://vaiinillaback-development.up.railway.app.evil.com/api/v1'],
    ['API_URL', 'http://vaiinillaback-development.up.railway.app/api/v1'],
    ['API_URL', 'https://vaiinillaback-development.up.railway.app:8443/api/v1'],
    ['API_URL', 'https://u:p@vaiinillaback-development.up.railway.app/api/v1'],
    ['API_URL', 'https://127.0.0.1/api/v1'],
    ['API_URL', 'no-es-url'],
    ['STAFF_URL', 'https://app.vaiinilla.app'],
    ['STAFF_URL', 'https://App.Vaiinilla.App'],
    ['STAFF_URL', 'https://dev.vaiinilla.app.'],
    ['LANDING_URL', 'https://vaiinilla.app'],
    ['LANDING_URL', 'https://www.vaiinilla.app'],
    // Cada variable solo acepta su propio host.
    ['STAFF_URL', 'https://sand-user.vaiinilla.app'],
  ];
  for (const [nombre, url] of malos) expect(() => exigirDevelop(nombre, url), `${nombre}=${url}`).toThrow(/^Bloqueado:/);
});

test('el mensaje de bloqueo no trae la URL completa', () => {
  let msg = '';
  try { exigirDevelop('API_URL', 'https://api.vaiinilla.app/api/v1?token=secreto'); } catch (e) { msg = (e as Error).message; }
  expect(msg).toContain('api.vaiinilla.app');
  expect(msg).not.toContain('secreto');
});

test('fetchDevelop no manda peticiones fuera de la lista blanca', async () => {
  const pedidas: string[] = [];
  const falso = crearFetchDevelop(async (input) => { pedidas.push(String(input)); return new Response('{}', { status: 200 }); });
  await expect(falso('https://api.vaiinilla.app/api/v1/pedidos', { method: 'POST' })).rejects.toThrow(/^Bloqueado:/);
  await expect(falso('https://evil.com/x')).rejects.toThrow(/^Bloqueado:/);
  await expect(falso(new URL('https://APP.VAIINILLA.APP/'))).rejects.toThrow(/^Bloqueado:/);
  expect(pedidas).toEqual([]);
  await falso('https://vaiinillaback-development.up.railway.app/api/v1/pedidos');
  await falso('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x', { method: 'POST' });
  expect(pedidas).toHaveLength(2);
  expect(esHostPermitido('https://cdn.otro.com/a.js')).toBe(false);
  expect(() => exigirHostPermitido('https://dev.vaiinilla.app/assets/a.js')).not.toThrow();
});

test('fetchDevelop no sigue una redirección a un host fuera de la lista', async () => {
  const pedidas: string[] = [];
  const falso = crearFetchDevelop(async (input) => {
    pedidas.push(String(input));
    return new Response(null, { status: 302, headers: { location: 'https://vaiinillaback-production.up.railway.app/api/v1/x' } });
  });
  await expect(falso('https://vaiinillaback-development.up.railway.app/api/v1/x')).rejects.toThrow(/^Bloqueado:/);
  expect(pedidas).toEqual(['https://vaiinillaback-development.up.railway.app/api/v1/x']);
});

test('fetchDevelop sigue redirecciones dentro de develop y quita Authorization al cambiar de host', async () => {
  const vistas: { url: string; auth: string | null; metodo?: string }[] = [];
  const falso = crearFetchDevelop(async (input, init) => {
    const url = String(input);
    vistas.push({ url, auth: new Headers(init?.headers).get('authorization'), metodo: init?.method });
    if (url.endsWith('/a')) return new Response(null, { status: 303, headers: { location: '/api/v1/b' } });
    if (url.endsWith('/b')) return new Response(null, { status: 307, headers: { location: 'https://dev.vaiinilla.app/c' } });
    return new Response('ok', { status: 200 });
  });
  const r = await falso('https://vaiinillaback-development.up.railway.app/api/v1/a', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: '{}' });
  expect(await r.text()).toBe('ok');
  expect(vistas.map((v) => [v.url, v.auth, v.metodo])).toEqual([
    ['https://vaiinillaback-development.up.railway.app/api/v1/a', 'Bearer t', 'POST'],
    ['https://vaiinillaback-development.up.railway.app/api/v1/b', 'Bearer t', 'GET'],
    ['https://dev.vaiinilla.app/c', null, 'GET'],
  ]);
});

test('ningún helper ni prueba usa fetch directo (todo pasa por fetchDevelop)', () => {
  const raiz = join(__dirname, '..', '..');
  const archivos: string[] = [join(raiz, 'playwright.config.ts')];
  const recorrer = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) recorrer(p);
      else if (p.endsWith('.ts')) archivos.push(p);
    }
  };
  recorrer(join(raiz, 'helpers'));
  recorrer(join(raiz, 'tests'));
  const permitidos = new Set(['helpers/guarda.ts', 'tests/seguridad/guarda.spec.ts']);
  const directos = archivos
    .map((p) => relative(raiz, p).split('\\').join('/'))
    .filter((r) => !permitidos.has(r))
    .flatMap((r) => readFileSync(join(raiz, r), 'utf8').split('\n').map((l, i) => ({ r, i: i + 1, l })))
    .filter(({ l }) => /(?<![\w.])fetch\s*\(/.test(l) || /globalThis\.fetch|\bundici\b/.test(l))
    .map(({ r, i }) => `${r}:${i}`);
  expect(directos, 'usa fetchDevelop de helpers/guarda.ts').toEqual([]);
});
