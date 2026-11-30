// Decisión de acceso compartida por la ruta HTTP y por el canal MQTT del controlador.
import { leerPase, validarAcceso } from './qr.js';

/**
 * @param {object} args
 * @param {object} args.repo
 * @param {string} args.secretoQR
 * @param {string} args.token
 * @param {string|null} args.idCancha  Cancha donde se leyó el pase (null si no se conoce).
 * @param {Date} args.ahora
 * @param {'nube'|'lista_local'} args.origen
 */
export async function decidirAcceso({ repo, secretoQR, token, idCancha, ahora, origen = 'nube' }) {
  const pase = leerPase(token, secretoQR);
  const reserva = pase.ok ? await repo.obtenerReserva(pase.reservaId) : null;

  let decision;
  if (reserva && idCancha && reserva.idCancha !== idCancha) {
    decision = { permitir: false, motivo: 'cancha_incorrecta' };
  } else {
    decision = validarAcceso({ token, secreto: secretoQR, reserva, ahora });
  }

  await repo.registrarEvento({
    idCancha: idCancha ?? reserva?.idCancha ?? null,
    idReserva: reserva?.id ?? null,
    permitido: decision.permitir,
    motivo: decision.motivo,
    origen,
  });
  return { ...decision, reserva };
}
