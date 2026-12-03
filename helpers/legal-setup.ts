import { randomUUID } from 'node:crypto';
import { API_URL, firebaseIdToken } from './api';
import { exigirDevelop } from './guarda';

/**
 * globalSetup: antes de todas las pruebas, cada cuenta QA acepta la versión legal vigente
 * si el backend se la pide. Desde back#316/#318, POST /sesiones/contexto (y contexto-cliente)
 * responde 403 LEGAL_CONSENT_REQUIRED mientras la identidad no acepte, y tumba en cascada las pruebas.
 *
 * Acepta por el endpoint normal (POST /identidad/alta), igual que el reconsent-gate de web:
 * sin headers especiales ni bypass. Antes de cualquier petición valida API_URL contra la lista
 * blanca de develop (helpers/guarda.ts) y aborta toda la corrida si no coincide.
 * Es idempotente: si `meta.reconsentimiento.requerido` no es true, no llama al alta.
 * Si a una cuenta le falta un secreto, lo dice por nombre y sigue con las demás.
 * Si una cuenta falla, sigue con las demás y al final falla con todas las cuentas que fallaron.
 * Nunca imprime tokens, correos ni contraseñas.
 */
const TIMEOUT_MS = 30_000;

type Cuenta = { nombre: string; emailVar: string; passwordVar: string };
export const CUENTAS_QA: Cuenta[] = [
  { nombre: 'admin', emailVar: 'QA_ADMIN_EMAIL', passwordVar: 'QA_FIREBASE_DEV_PASSWORD' },
  { nombre: 'caja', emailVar: 'QA_CAJA_EMAIL', passwordVar: 'QA_FIREBASE_DEV_PASSWORD' },
  { nombre: 'cocina', emailVar: 'QA_COCINA_EMAIL', passwordVar: 'QA_FIREBASE_DEV_PASSWORD' },
  { nombre: 'cliente', emailVar: 'QA_CLIENTE_EMAIL', passwordVar: 'QA_CLIENTE_PASSWORD' },
  { nombre: 'otro admin', emailVar: 'OTRO_ADMIN_EMAIL', passwordVar: 'OTRO_ADMIN_PASSWORD' },
];

type Reconsentimiento = { requerido?: boolean; terminos_version?: string; privacidad_version?: string };

/** Quita de un texto cualquier secreto conocido (correos y contraseñas de las cuentas QA). */
function redactar(texto: string): string {
  const secretos = new Set<string>();
  for (const c of CUENTAS_QA) {
    for (const v of [process.env[c.emailVar], process.env[c.passwordVar]]) if (v) secretos.add(v);
  }
  let t = texto;
  for (const s of [...secretos].sort((a, b) => b.length - a.length)) t = t.split(s).join('<oculto>');
  return t;
}

async function leerReconsentimiento(idToken: string): Promise<Reconsentimiento> {
  const r = await fetch(`${API_URL}/sesiones/accesos`, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let j: any = {};
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) throw new Error(`GET /sesiones/accesos respondió ${r.status} ${j?.error?.code ?? ''}`.trim());
  const rc = j?.meta?.reconsentimiento;
  if (!rc || typeof rc !== 'object') throw new Error('GET /sesiones/accesos no trae meta.reconsentimiento');
  return rc;
}

async function aceptarSiHaceFalta(cuenta: string, email: string, password: string) {
  let idToken: string;
  try {
    idToken = await firebaseIdToken(email, password);
  } catch (e) {
    throw new Error(`falló el login (${(e as Error)?.message ?? String(e)})`);
  }

  const antes = await leerReconsentimiento(idToken);
  if (antes.requerido !== true) {
    console.log(`[legal-setup] ${cuenta}: ya tiene aceptada la versión legal vigente; no se llama a /identidad/alta`);
    return;
  }

  console.log(`[legal-setup] ${cuenta}: debe aceptar términos ${antes.terminos_version} y privacidad ${antes.privacidad_version}; POST /identidad/alta`);
  const r = await fetch(`${API_URL}/identidad/alta`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({
      nombre: 'Equipo',
      terminos_version: antes.terminos_version,
      privacidad_version: antes.privacidad_version,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let j: any = {};
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (r.status !== 200 && r.status !== 201) {
    const codigo = j?.error?.code ? ` ${j.error.code}` : '';
    throw new Error(`POST /identidad/alta respondió ${r.status}${codigo}; sigue sin aceptar la versión legal`);
  }

  const despues = await leerReconsentimiento(idToken);
  if (despues.requerido === true) {
    throw new Error(`tras POST /identidad/alta (${r.status}) meta.reconsentimiento.requerido sigue en true`);
  }
  console.log(`[legal-setup] ${cuenta}: aceptó la versión legal vigente (alta ${r.status})`);
}

export default async function legalSetup() {
  // Falla cerrado: sin un host de develop no se hace ni el login ni el POST /identidad/alta.
  exigirDevelop('API_URL', API_URL);
  const fallas: string[] = [];
  for (const c of CUENTAS_QA) {
    const email = process.env[c.emailVar];
    const password = process.env[c.passwordVar];
    const faltan = [!email && c.emailVar, !password && c.passwordVar].filter(Boolean);
    if (faltan.length) {
      console.log(`[legal-setup] ${c.nombre}: falta ${faltan.join(' y ')}; se salta esta cuenta`);
      continue;
    }
    try {
      await aceptarSiHaceFalta(c.nombre, email!, password!);
    } catch (e) {
      const msg = redactar((e as Error)?.message ?? String(e));
      console.log(`[legal-setup] ${c.nombre}: ${msg}`);
      fallas.push(`${c.nombre}: ${msg}`);
    }
  }
  if (fallas.length) {
    throw new Error(`legal-setup: ${fallas.length} cuenta(s) QA sin aceptar la versión legal vigente -> ${fallas.join(' | ')}`);
  }
}
