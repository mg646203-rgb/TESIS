// Pase QR de CanCha Smart-Complex.
// Según el informe (Tabla 3.4 y CP-08): el pase tiene un token firmado con HMAC,
// vale durante la ventana de la reserva y se rechaza cuando vence.
//
// Reglas de tiempo (decididas por el equipo):
//   - Las luces se encienden 2 minutos antes del inicio (T - 2 min, ticket web).
//   - Las luces se apagan 60 minutos después del inicio: 55 min de partido + 5 min de despeje.
//   - El pase de un solo código sirve durante toda la franja (no es de un solo uso).

import { createHmac, timingSafeEqual } from 'node:crypto';

export const MINUTOS_ENCENDIDO_ANTES = 2;
export const MINUTOS_DURACION = 60;

const MS_MINUTO = 60 * 1000;

/** Calcula la ventana de validez de una reserva a partir de su hora de inicio. */
export function ventanaReserva(inicio) {
  const t = new Date(inicio).getTime();
  return {
    encendidoDesde: new Date(t - MINUTOS_ENCENDIDO_ANTES * MS_MINUTO),
    apagadoEn: new Date(t + MINUTOS_DURACION * MS_MINUTO),
  };
}

/** Genera el token del pase: base64url(reservaId.inicioMs) + "." + firma HMAC-SHA256. */
export function firmarPase({ reservaId, inicio }, secreto) {
  if (!secreto) throw new Error('Falta el secreto HMAC del pase');
  const payload = `${reservaId}.${new Date(inicio).getTime()}`;
  const firma = createHmac('sha256', secreto).update(payload).digest('base64url');
  return `${Buffer.from(payload).toString('base64url')}.${firma}`;
}

/** Verifica la firma y decodifica el pase. No mira la base de datos ni la hora. */
export function leerPase(token, secreto) {
  const partes = String(token ?? '').trim().split('.');
  if (partes.length !== 2 || !partes[0] || !partes[1]) {
    return { ok: false, motivo: 'formato_invalido' };
  }
  const [payloadB64, firma] = partes;
  const payload = Buffer.from(payloadB64, 'base64url').toString('utf8');
  const esperada = createHmac('sha256', secreto).update(payload).digest('base64url');

  const a = Buffer.from(firma);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, motivo: 'firma_invalida' };
  }

  const [reservaId, inicioMs] = payload.split('.');
  const inicio = new Date(Number(inicioMs));
  if (!reservaId || Number.isNaN(inicio.getTime())) {
    return { ok: false, motivo: 'formato_invalido' };
  }
  return { ok: true, reservaId, inicio };
}

/**
 * Decide si un pase abre el acceso y enciende las luces.
 * @param {object} args
 * @param {string} args.token        Token leído por el lector QR.
 * @param {string} args.secreto      Secreto HMAC del servidor.
 * @param {object|null} args.reserva Reserva encontrada: { id, estado, pagada }. null si no existe.
 * @param {Date} [args.ahora]        Momento de la lectura (inyectable para pruebas).
 * @returns {{ permitir: boolean, motivo: string, encendidoDesde?: Date, apagadoEn?: Date }}
 */
export function validarAcceso({ token, secreto, reserva, ahora = new Date() }) {
  const pase = leerPase(token, secreto);
  if (!pase.ok) return { permitir: false, motivo: pase.motivo };

  if (!reserva || reserva.id !== pase.reservaId) {
    return { permitir: false, motivo: 'reserva_no_existe' };
  }
  if (reserva.estado === 'liberada') {
    return { permitir: false, motivo: 'reserva_liberada' };
  }
  if (!reserva.pagada) {
    return { permitir: false, motivo: 'pago_pendiente' };
  }

  const { encendidoDesde, apagadoEn } = ventanaReserva(pase.inicio);
  if (ahora < encendidoDesde) {
    return { permitir: false, motivo: 'aun_no_inicia', encendidoDesde, apagadoEn };
  }
  if (ahora > apagadoEn) {
    return { permitir: false, motivo: 'pase_vencido', encendidoDesde, apagadoEn };
  }
  return { permitir: true, motivo: 'ok', encendidoDesde, apagadoEn };
}
