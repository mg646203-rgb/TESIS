# Cambios para cumplir el informe de tesis

Esta rama (`informe-arquitectura`) lleva el prototipo a la arquitectura descrita en el informe EV2.
Cada cambio indica la sección del informe que lo respalda.

## Decisiones tomadas

| Tema | Decisión | Respaldo en el informe |
|---|---|---|
| Hora de apagado | 60 min desde el inicio (55 min de partido + 5 min de despeje) | Normas del recinto |
| Encendido | T - 2 min, igual que el ticket web | Ticket web "Encendido automático (T - 2 min)" |
| Validez del QR | Dura toda la franja, no es de un solo uso | Modelo de datos: el código vence al terminar la reserva; CP-08 |
| Validación del ESP32 | Primero con la nube por MQTT; si falla la red, lista local | Tabla 3.4 (MQTT); UC10; CP-05 |
| Token del QR | Firmado con HMAC-SHA256 en el servidor | Tipos del frontend ("Token criptográfico HMAC"); HU-03 |

## Estado de esta rama

- [x] `server/src/qr.js`: firma y verificación del pase, ventana T-2 a T+60, rechazo de pase vencido, firma alterada, reserva sin pago o liberada.
- [x] `server/test/qr.test.js`: 10 pruebas, cubren CP-08 y HU-03.
- [x] `server/db/schema.sql`: tablas del informe en PostgreSQL 16 (usuario, cancha, franja, reserva, pago, evento de acceso).
- [ ] API Express con JWT sobre HTTPS (Tabla 3.4).
- [ ] Broker Mosquitto con TLS en el puerto 8883 y cliente MQTT del servidor.
- [ ] Migración de la web de Supabase a la API.
- [ ] Firmware del ESP32: lista local, temporizador de apagado y reconexión.
- [ ] Manifest y service worker para la PWA.
- [ ] Pruebas de la maqueta: CP-03, CP-04, CP-05, CP-08, CP-10.

## Cómo correr las pruebas

```bash
npm run test:server
```

No requiere dependencias nuevas: usa el ejecutor de pruebas integrado de Node.js (v18+).

## Problemas que corrige respecto al código anterior

- Las políticas de Supabase permitían que cualquier visitante anónimo leyera todas las reservas, incluidos los códigos QR.
- `validateQRAccess` no revisaba la hora: concedía acceso a cualquier reserva pagada.
- El código QR era un texto guardado, sin firma.
