// Punto de entrada del servidor. Variables de entorno en server/.env.example.
// Recordatorio: el servidor debe correr con TZ=America/Santiago para que "el día" de la lista local sea el de Chillán.

import { readFileSync } from 'node:fs';
import pg from 'pg';
import { crearApp } from './app.js';
import { decidirAcceso } from './acceso.js';
import { crearRepo } from './repo.js';
import { crearPublicador } from './mqtt.js';
import { ventanaReserva } from './qr.js';
import { crearWebpay } from './webpay.js';

const env = process.env;
for (const variable of ['DATABASE_URL', 'SECRETO_QR', 'SECRETO_JWT']) {
  if (!env[variable]) throw new Error(`Falta la variable de entorno ${variable}`);
}

const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
const repo = crearRepo(pool);

const publicador = env.MQTT_URL
  ? crearPublicador({
      url: env.MQTT_URL,
      usuario: env.MQTT_USUARIO,
      clave: env.MQTT_CLAVE,
      ca: env.MQTT_CA ? readFileSync(env.MQTT_CA) : undefined,
    })
  : null;

const webpay = env.WEBPAY_HABILITADO === 'true' ? crearWebpay(env) : null;

const app = crearApp({
  repo,
  secretoQR: env.SECRETO_QR,
  secretoJWT: env.SECRETO_JWT,
  publicador,
  webpay,
  urlFrontend: env.FRONTEND_URL ?? 'http://localhost:5173',
  pagoSimuladoHabilitado: env.PAGO_SIMULADO === 'true',
});

// Accesos que el controlador resolvió con su lista local, para dejar registro (ver CAMBIOS.md).
publicador?.alRecibirEvento(async ({ dispositivo, permitido, motivo }) => {
  const idCancha = await repo.canchaPorDispositivo(dispositivo);
  if (!idCancha) return;
  await repo.registrarEvento({ idCancha, idReserva: null, permitido, motivo, origen: 'lista_local' });
});

// Consultas del controlador: el ESP32 pregunta al leer un QR y la nube responde (Tabla 3.4, SLA-2).
publicador?.alRecibirConsulta(async ({ dispositivo, token }) => {
  const idCancha = await repo.canchaPorDispositivo(dispositivo);
  const decision = await decidirAcceso({
    repo, secretoQR: env.SECRETO_QR, token, idCancha, ahora: new Date(), origen: 'nube',
  });
  publicador.responderAcceso(dispositivo, {
    permitir: decision.permitir,
    motivo: decision.motivo,
    apagadoEn: decision.apagadoEn,
  });
  if (decision.permitir && decision.reserva) {
    publicador.ordenarEncendido({ dispositivo, apagadoEn: decision.apagadoEn });
  }
});

/** Publica a cada controlador la lista de códigos válidos del día (lista local, para cuando falle la red). */
async function publicarListasDelDia() {
  if (!publicador) return;
  const desde = new Date();
  desde.setHours(0, 0, 0, 0);
  const hasta = new Date(desde.getTime() + 24 * 60 * 60 * 1000);

  const entradas = await repo.listaDelDia(desde, hasta);
  const porDispositivo = new Map();
  for (const e of entradas) {
    if (!porDispositivo.has(e.dispositivo)) porDispositivo.set(e.dispositivo, []);
    porDispositivo.get(e.dispositivo).push({
      codigo: e.codigo,
      inicio: e.inicio,
      apagadoEn: ventanaReserva(e.inicio).apagadoEn,
    });
  }
  for (const [dispositivo, lista] of porDispositivo) {
    publicador.publicarListaDia(dispositivo, lista);
  }
}

const puerto = Number(env.PORT ?? 3000);
app.listen(puerto, () => console.log(`API de CanCha escuchando en el puerto ${puerto}`));

publicarListasDelDia().catch((err) => console.error('[Lista] Error al publicar:', err));
setInterval(() => {
  publicarListasDelDia().catch((err) => console.error('[Lista] Error al publicar:', err));
}, 5 * 60 * 1000);
