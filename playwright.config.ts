import { defineConfig, devices } from '@playwright/test';

import { urlDevelop } from './helpers/guarda';

// Solo develop, con lista blanca (helpers/guarda.ts): cualquier otro host aborta aquí, al cargar
// el config, antes del globalSetup y de cualquier petición. API_URL se valida aquí también.
export const LANDING_URL = urlDevelop('LANDING_URL');
export const STAFF_URL = urlDevelop('STAFF_URL');
urlDevelop('API_URL');

export default defineConfig({
  testDir: './tests',
  // Una sola vez antes de todo: la cuenta admin QA acepta la versión legal vigente si el back la pide.
  globalSetup: './helpers/legal-setup.ts',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { trace: 'off', screenshot: 'off', video: 'off', ...devices['Desktop Chrome'] },
  projects: [
    { name: 'publico', testMatch: /publico\/.*\.spec\.ts/, use: { baseURL: LANDING_URL } },
    { name: 'staff', testMatch: /(staff|pedidos|caja|domicilio|seguridad|regresiones|pagos|wallet|reservas)\/.*\.spec\.ts/, use: { baseURL: STAFF_URL } },
    // Cambia barra_prepara del negocio: corre al final, sola, para no interferir con otros pedidos.
    { name: 'banderas', testMatch: /cocina\/.*\.spec\.ts/, dependencies: ['staff'], use: { baseURL: STAFF_URL } },
  ],
});
