// Comunicación nube <-> controlador del predio por MQTT sobre TLS (puerto 8883).
// Tabla 3.4 del informe: QoS 1 para eventos de acceso y órdenes; keep-alive de 30 s.
//
// Temas por dispositivo (dispositivo = id_dispositivo de la cancha, ej: ESP32-BABY1-SEC01):
//   cancha/<dispositivo>/lista            retenido, QoS 1: códigos válidos del día (lista local, UC10)
//   cancha/<dispositivo>/acceso/consulta  el ESP32 pregunta a la nube al leer un QR
//   cancha/<dispositivo>/acceso/respuesta la nube responde permitir / denegar
//   cancha/<dispositivo>/luz/orden        encender hasta una hora de apagado (HU-06)

import mqtt from 'mqtt';

export function crearPublicador({ url, usuario, clave, ca }) {
  const cliente = mqtt.connect(url, {
    username: usuario,
    password: clave,
    keepalive: 30,
    reconnectPeriod: 5000,
    ca,
    rejectUnauthorized: true,
  });

  cliente.on('error', (err) => console.error('[MQTT] Error de conexión:', err.message));

  return {
    cliente,

    /** Llama a `fn({ dispositivo, permitido, motivo })` cuando el controlador informa un acceso hecho con la lista local. */
    alRecibirEvento(fn) {
      cliente.on('message', (topic, mensaje) => {
        const partes = topic.split('/');
        if (partes.length !== 4 || partes[2] !== 'acceso' || partes[3] !== 'evento') return;
        try {
          const { permitido, motivo } = JSON.parse(mensaje.toString());
          fn({ dispositivo: partes[1], permitido: Boolean(permitido), motivo: String(motivo ?? '') });
        } catch {
          // Mensaje mal formado: se ignora.
        }
      });
    },

    /** Llama a `fn({ dispositivo, token })` cada vez que un controlador pregunta por un QR. */
    alRecibirConsulta(fn) {
      cliente.on('connect', () => cliente.subscribe(['cancha/+/acceso/consulta', 'cancha/+/acceso/evento'], { qos: 1 }));
      cliente.on('message', (topic, mensaje) => {
        const partes = topic.split('/');
        if (partes.length !== 4 || partes[2] !== 'acceso' || partes[3] !== 'consulta') return;
        try {
          const { token } = JSON.parse(mensaje.toString());
          fn({ dispositivo: partes[1], token });
        } catch {
          // Mensaje mal formado: se ignora.
        }
      });
    },

    publicarListaDia(dispositivo, entradas) {
      const cuerpo = JSON.stringify(
        entradas.map((e) => ({ c: e.codigo, i: e.inicio.getTime(), a: e.apagadoEn.getTime() })),
      );
      cliente.publish(`cancha/${dispositivo}/lista`, cuerpo, { qos: 1, retain: true });
    },

    responderAcceso(dispositivo, { permitir, motivo, apagadoEn }) {
      const cuerpo = { permitir, motivo, apagarEn: apagadoEn ? apagadoEn.getTime() : null };
      cliente.publish(`cancha/${dispositivo}/acceso/respuesta`, JSON.stringify(cuerpo), { qos: 1 });
    },

    ordenarEncendido({ dispositivo, apagadoEn }) {
      const cuerpo = JSON.stringify({ accion: 'encender', apagarEn: apagadoEn.getTime() });
      cliente.publish(`cancha/${dispositivo}/luz/orden`, cuerpo, { qos: 1 });
    },

    ordenarApagado({ dispositivo }) {
      cliente.publish(`cancha/${dispositivo}/luz/orden`, JSON.stringify({ accion: "apagar" }), { qos: 1 });
    },

    cerrar() {
      return cliente.endAsync();
    },
  };
}
