// Lo que impide que llegue trabajo nuevo a un dominio (ingesta apagada o con error, Hermes
// sin conectar o frenado): se avisa en todas sus vistas, no solo en Estado (sin React, con tests).
import { fechaHora, textoAlertaIa } from './formato.js';

// La pausa por límite de uso, de estadoCola (pausa_por_limite_hasta) o de las alertas del dominio.
function pausaHasta(estado) {
  return estado?.pausa_por_limite_hasta ?? (estado?.alertas_ia ?? []).find((a) => a.motivo === 'limite')?.hasta ?? null;
}

const horaMinutos = (iso, zona) =>
  new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: zona });

/**
 * Lo que dice el pie de la barra lateral: «Servidor ✓ · Hermes ✓» y no «Conectado» a secas.
 * { tono: 'ok' | 'aviso' | 'error', texto }; sin el estado de Licitaciones, solo el servidor.
 */
export function estadoConexion(conectado, estado, zona = undefined) {
  if (!conectado) return { tono: 'error', texto: 'Sin conexión con el servidor' };
  if (!estado) return { tono: 'ok', texto: 'Servidor ✓' };
  if (estado.hermes !== 'configurado') return { tono: 'aviso', texto: 'Servidor ✓ · Hermes ✗' };
  const hasta = pausaHasta(estado);
  if (hasta && Date.parse(hasta) > Date.now())
    return { tono: 'aviso', texto: `Servidor ✓ · Hermes en pausa hasta ${horaMinutos(hasta, zona)}` };
  return { tono: 'ok', texto: 'Servidor ✓ · Hermes ✓' };
}

// La actividad de una fuente no permite deducir por qué faltan novedades en otra.
function textoSinNovedades(a) {
  if (!a.fuente)
    return `La ingesta lleva más de 6 h sin traer nada nuevo. Lo último es del ${fechaHora(a.desde)}. Prueba «Sincronizar ahora».`;
  const base = `${a.nombre} lleva más de ${a.horas} h sin novedades observadas. La última es del ${fechaHora(a.desde)}.`;
  const alDia = a.al_dia ?? [];
  const otras = alDia.length ? ` Hay novedades recientes en ${alDia.join(' y ')}.` : '';
  return `${base}${otras} Prueba «Sincronizar ahora» y comprueba la fuente si sigue igual.`;
}

export function textoRecuperacion(r) {
  const estado = r.estado === 'bloqueada' ? 'recuperación bloqueada' : 'recuperando';
  const desde = r.desde ? ` desde ${fechaHora(r.desde)}` : ' desde el inicio de la carga';
  const hasta = r.objetivo ? ` hasta ${fechaHora(r.objetivo)}` : ' sin fecha final confirmada';
  return `${estado}${desde}${hasta}.`;
}

// Los avisos de operación que calcula el servidor: la ingesta en marcha que no trae
// nada y la criba que falla más de la cuenta, que antes solo se veían mirando los contadores.
function textoAlertaOperacion(a) {
  if (a.motivo === 'ingesta_prefiltro_pendiente')
    return `${a.nombre} · ${a.pendientes} pendientes de prefiltro. Se reintentará en la próxima vuelta.`;
  if (a.motivo === 'ingesta_sin_carga') return `${a.nombre} sigue sin primera carga confirmada.`;
  if (a.motivo === 'ingesta_error') return `${a.nombre} tuvo un error de conexión o formato. ${a.detalle}`;
  if (a.motivo === 'ingesta_recuperacion')
    return `${a.nombre} · ${textoRecuperacion(a)}${a.detalle ? ' ' + a.detalle : ''}`;
  if (a.motivo === 'ingesta_sin_novedades') return textoSinNovedades(a);
  if (a.motivo === 'criba_con_fallos') {
    return `La criba ha fallado en ${a.fallidos} de ${a.total} lotes en los últimos 7 días (más del 20 %): esas candidatas vuelven a la cola. Mira la causa en Ajustes › Hermes.`;
  }
  return null;
}

/** [{ tono: 'aviso' | 'error', texto }] a partir del estado de Licitaciones. */
export function alertasDeEstado(estado) {
  if (!estado) return [];
  const out = [];
  if (estado.activo === false)
    out.push({
      tono: 'aviso',
      texto:
        'La ingesta está apagada: se ve lo guardado, pero no llega nada nuevo. La enciende quien administra el servidor.',
    });
  if (estado.hermes !== 'configurado') {
    out.push({
      tono: 'aviso',
      texto:
        'La criba por IA está en espera porque Hermes no está conectado. Las candidatas se guardan y se cribarán cuando lo esté.',
    });
  }
  if (estado.aviso_hermes) out.push({ tono: 'aviso', texto: `${estado.aviso_hermes}.` });
  for (const a of estado.alertas_ia ?? []) out.push({ tono: 'aviso', texto: textoAlertaIa(a) });
  for (const a of estado.alertas_operacion ?? []) {
    const texto = textoAlertaOperacion(a);
    if (texto) out.push({ tono: 'aviso', texto });
  }
  if (estado.ingesta?.error)
    out.push({ tono: 'error', texto: `La ingesta se detuvo: ${estado.ingesta.error}. Se reinicia sola.` });
  return out;
}
