import { expect, test } from '@playwright/test';
import { PASSWORD } from '../../helpers/app';
import { apiStaff, productosMixtos, transicion, cancelar, cerrarCajaActiva, abrirCajaSiFalta } from '../../helpers/api';

// Enciende barra_prepara solo en usagi-pruebas, recorre un pedido de barra y RESTAURA el valor previo.
// El backend no deja cambiar barra_prepara con una sesión de caja abierta (409 CONFIG_TRANSITION_BLOCKED
// / OPEN_CASH_SESSION), y los tests de caja la dejan abierta a propósito. Por eso:
//   1. cierra la caja con el admin (sin forzar) y enciende la bandera;
//   2. reabre la caja con QA_CAJA para que el pedido se pueda cobrar al momento (sin caja abierta
//      `cobrar_ahora` no cobra y el pedido se queda por cobrar, sin poder pasar a preparando);
//   3. al final, pase o falle: cancela el pedido, vuelve a cerrar la caja, restaura la bandera con la
//      caja cerrada y la verifica, y deja la caja abierta con QA_CAJA. Cada paso corre aunque falle otro.
function detalle(r: { status: number; error: any }) {
  return `${r.status} ${r.error?.code ?? ''} ${JSON.stringify(r.error?.details?.[0]?.reason_codes ?? r.error ?? '')}`;
}

test('barra_prepara encendida: pedido de barra pasa por preparando → listo y se restaura la bandera', async () => {
  test.skip(!PASSWORD, 'Falta QA_FIREBASE_DEV_PASSWORD');
  test.setTimeout(120_000);
  const admin = await apiStaff('admin');
  const caja = await apiStaff('caja');
  const previo = (await admin.get('/establecimiento/configuracion')).data.barra_prepara;
  const cambiar = previo !== true;
  let tocoCaja = false; // cerró la caja de los tests de caja o abrió una a mitad del test
  let id: string | undefined;
  let fallo: unknown;
  let fallido = false;
  try {
    if (cambiar) {
      // Si no deja cerrar (cuentas abiertas, etc.) truena aquí con el error del backend.
      tocoCaja = (await cerrarCajaActiva(admin)) !== null;
      const on = await admin.patch('/establecimiento/configuracion', { barra_prepara: true });
      expect(on.status, `encender barra_prepara: ${detalle(on)}`).toBe(200);
      tocoCaja = (await abrirCajaSiFalta(caja, '500.00')).abierta || tocoCaja;
    }
    const { barra } = await productosMixtos(caja);
    const p = await caja.post('/pedidos', { metodo_pago: 'efectivo', destino: 'para_llevar', nombre_cliente: 'e2e barra', cobrar_ahora: true, items: [{ producto_id: barra.id, cantidad: 1 }] });
    expect(p.status, JSON.stringify(p.error)).toBe(201);
    id = p.data.id;
    test.info().annotations.push({ type: 'estado inicial', description: p.data.estado });
    expect(['entregado', 'listo']).not.toContain(p.data.estado);
    const prep = await transicion(caja, id!, 'preparando');
    expect([201, 409]).toContain(prep.status);
    const listo = await transicion(caja, id!, 'listo');
    expect(listo.status, JSON.stringify(listo.error)).toBe(201);
    expect((await caja.get(`/pedidos/${id}`)).data.estado).toBe('listo');
  } catch (e) {
    fallo = e;
    fallido = true;
  }

  // Limpieza: cada paso corre aunque falle el anterior. Los errores se juntan y se lanzan al
  // final; si el test ya había fallado, se lanza ese error y los de limpieza van como anotación.
  const errores: string[] = [];
  const paso = async (nombre: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { errores.push(`${nombre}: ${e instanceof Error ? e.message : String(e)}`); }
  };
  await paso('cancelar pedido', async () => {
    if (!id) return;
    const c = await cancelar(admin, id);
    expect(['cancelado', 'entregado'], `cancelar pedido ${id}: ${detalle(c)}`).toContain((await admin.get(`/pedidos/${id}`)).data?.estado);
  });
  // Se restaura según el valor real, por si el PATCH se aplicó aunque la respuesta no fue 200.
  const hayQueRestaurar = async () => (await admin.get('/establecimiento/configuracion')).data?.barra_prepara !== previo;
  await paso('cerrar caja antes de restaurar', async () => { if (await hayQueRestaurar()) await cerrarCajaActiva(admin); });
  await paso('restaurar barra_prepara', async () => {
    if (!(await hayQueRestaurar())) return;
    const off = await admin.patch('/establecimiento/configuracion', { barra_prepara: previo });
    expect(off.status, `restaurar barra_prepara: ${detalle(off)}`).toBe(200);
  });
  await paso('verificar bandera', async () => {
    expect((await admin.get('/establecimiento/configuracion')).data?.barra_prepara, 'bandera restaurada').toBe(previo);
  });
  // Deja la caja como la dejan los tests de caja: abierta con QA_CAJA.
  await paso('reabrir caja', async () => { if (tocoCaja) await abrirCajaSiFalta(caja, '500.00'); });

  if (errores.length) {
    test.info().annotations.push({ type: 'limpieza con errores', description: errores.join(' | ') });
    console.error(`[barra] limpieza con errores: ${errores.join(' | ')}`);
  }
  if (fallido) throw fallo;
  if (errores.length) throw new Error(`Limpieza incompleta: ${errores.join(' | ')}`);
});

test('cocina no puede cambiar banderas del negocio', async () => {
  test.skip(!PASSWORD, 'Falta QA_FIREBASE_DEV_PASSWORD');
  const cocina = await apiStaff('cocina');
  const r = await cocina.patch('/establecimiento/configuracion', { barra_prepara: true });
  expect(r.status).toBe(403);
});
