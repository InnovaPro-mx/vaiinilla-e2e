import { randomUUID } from 'node:crypto';
import { API_URL, firebaseIdToken } from './api';

/**
 * globalSetup: antes de todas las pruebas, la cuenta admin QA acepta la versión legal vigente
 * si el backend se la pide. Desde back#316/#318, POST /sesiones/contexto responde 403
 * LEGAL_CONSENT_REQUIRED mientras la identidad no acepte, y tumba en cascada las pruebas de staff.
 *
 * Acepta por el endpoint normal (POST /identidad/alta), igual que el reconsent-gate de web:
 * sin headers especiales ni bypass. Solo la cuenta admin QA (también cubre las pruebas que
 * usan esa misma cuenta con rol cliente). API_URL ya bloquea producción en helpers/api.ts.
 * Es idempotente: si `meta.reconsentimiento.requerido` no es true, no llama al alta.
 * Nunca imprime tokens, correos ni contraseñas.
 */
const TIMEOUT_MS = 30_000;

type Reconsentimiento = { requerido?: boolean; terminos_version?: string; privacidad_version?: string };

async function leerReconsentimiento(idToken: string): Promise<Reconsentimiento> {
  const r = await fetch(`${API_URL}/sesiones/accesos`, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let j: any = {};
  try { j = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) throw new Error(`legal-setup: GET /sesiones/accesos respondió ${r.status} ${j?.error?.code ?? ''}`.trim());
  const rc = j?.meta?.reconsentimiento;
  if (!rc || typeof rc !== 'object') throw new Error('legal-setup: GET /sesiones/accesos no trae meta.reconsentimiento');
  return rc;
}

export default async function legalSetup() {
  const email = process.env.QA_ADMIN_EMAIL;
  const password = process.env.QA_FIREBASE_DEV_PASSWORD;
  if (!email || !password) return;

  let idToken: string;
  try {
    idToken = await firebaseIdToken(email, password);
  } catch (e) {
    // firebaseIdToken pone el correo en el mensaje; aquí no se imprime.
    const msg = (e as Error)?.message ?? String(e);
    throw new Error(`legal-setup: falló el login de la cuenta admin QA (${msg.split(email).join('<admin>')})`);
  }

  const antes = await leerReconsentimiento(idToken);
  if (antes.requerido !== true) {
    console.log('[legal-setup] admin QA ya tiene aceptada la versión legal vigente; no se llama a /identidad/alta');
    return;
  }

  console.log(`[legal-setup] admin QA debe aceptar términos ${antes.terminos_version} y privacidad ${antes.privacidad_version}; POST /identidad/alta`);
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
    throw new Error(`legal-setup: POST /identidad/alta respondió ${r.status} ${j?.error?.code ?? ''}; la cuenta admin QA sigue sin aceptar la versión legal`.trim());
  }

  const despues = await leerReconsentimiento(idToken);
  if (despues.requerido === true) {
    throw new Error(`legal-setup: tras POST /identidad/alta (${r.status}) meta.reconsentimiento.requerido sigue en true para la cuenta admin QA`);
  }
  console.log(`[legal-setup] admin QA aceptó la versión legal vigente (alta ${r.status})`);
}
