import { expect, Page, test } from '@playwright/test';
import { capturarErrores, entrar, PASSWORD } from '../../helpers/app';

// Smoke de pantallas de admin: sin pantalla blanca, sin errores de consola/JS, sin llamadas a producción.
const RUTAS = ['/app', '/app/menu', '/app/pedidos', '/app/cashback', '/app/flujo', '/app/espacios', '/app/invitaciones', '/app/configuracion', '/app/reportes', '/app/pos', '/app/cocina'];
const PROD = /(^|\/\/)(app\.|www\.)?vaiinilla\.app|vaiinillaback-production|lklljmierjcjfrjmyjlw/;

/**
 * Navega dentro de la SPA sin recargar: un `page.goto` por ruta vuelve a pedir `/sesiones/accesos`
 * (límite de 20 por minuto por token) y da 429. Clic en el enlace del menú si existe; si no, cambia la
 * ruta con el historial del navegador, que el router de la app atiende igual.
 */
async function irEnSpa(page: Page, ruta: string) {
  const antes = new URL(page.url()).pathname;
  // Cuenta los replaceState: el router redirige con replace, y eso permite distinguir una redirección
  // legítima a /app (la URL no cambia si ya estábamos en /app) de «no navegó».
  await page.evaluate(() => {
    const w = window as any;
    if (!w.__replaces) {
      w.__replaces = { n: 0 };
      const orig = history.replaceState.bind(history);
      history.replaceState = (...a: Parameters<History['replaceState']>) => { w.__replaces.n++; return orig(...a); };
    }
    w.__replaces.n = 0;
  });
  const enlace = page.locator(`a[href="${ruta}"]:visible`).first();
  if (await enlace.count()) {
    await enlace.click();
  } else {
    await page.evaluate((r) => {
      window.history.pushState({}, '', r);
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }, ruta);
  }
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p);
  // Si la ruta pedida es la actual no hay cambio que esperar. Si es otra, la URL tiene que cambiar:
  // si no, las aserciones revisarían la pantalla anterior y el test pasaría sin visitar la ruta.
  if (norm(ruta) !== norm(antes)) {
    const cambio = () => page.evaluate((a) => location.pathname.replace(/(.)\/$/, '$1') !== a || (window as any).__replaces?.n > 0, norm(antes));
    await expect
      .poll(cambio, { timeout: 10_000, message: `No navegó a ${ruta}: se quedó en ${page.url()}` })
      .toBe(true);
  }
  // Puede terminar en la ruta pedida o en /app (la web redirige las rutas que no existen o no son del rol).
  const final = norm(new URL(page.url()).pathname);
  expect([norm(ruta), '/app'], `${ruta} terminó en ${page.url()}`).toContain(final);
  test.info().annotations.push({ type: 'ruta', description: `${ruta} -> ${final}${final === norm(ruta) ? '' : ' (redirigió)'}` });
}

test('admin: pantallas sin consola roja ni producción', async ({ page }) => {
  test.skip(!PASSWORD, 'Falta QA_FIREBASE_DEV_PASSWORD');
  test.setTimeout(240_000);
  const errores = capturarErrores(page);
  const consola: string[] = [];
  const prod: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of 40[134]/.test(m.text())) consola.push(m.text().slice(0, 200)); });
  page.on('request', (r) => { if (PROD.test(r.url())) prod.push(r.url()); });
  await entrar(page, 'admin');
  for (const ruta of RUTAS) {
    await irEnSpa(page, ruta);
    await expect(page.locator('#root'), ruta).not.toBeEmpty({ timeout: 20_000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    expect((await page.locator('#root').innerText()).trim().length, `${ruta} vacío`).toBeGreaterThan(0);
    await expect(page.getByText(/Something went wrong|Unexpected Application Error|Algo salió mal/i), ruta).toHaveCount(0);
    const html = await page.content();
    expect(html.match(/https:\/\/(app\.|www\.)?vaiinilla\.app[^"' <]*/g) ?? [], `${ruta} enlaza producción`).toEqual([]);
  }
  expect(prod, 'peticiones a producción').toEqual([]);
  expect(errores, 'errores de JS').toEqual([]);
  expect.soft(consola, 'console.error').toEqual([]);
});
