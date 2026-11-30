# Cambios para cumplir el informe de tesis

Esta rama (`informe-arquitectura`) lleva el prototipo a la arquitectura descrita en el informe EV2.
Cada cambio indica la sección del informe que lo respalda.

## Decisiones tomadas

| Tema | Decisión | Respaldo en el informe |
|---|---|---|
| Hora de apagado | 60 min desde el inicio (55 min de partido + 5 min de despeje) | Normas del recinto |
| Encendido | T - 2 min, igual que el ticket web | Ticket web "Encendido automático (T - 2 min)" |
| Validez del QR | Dura toda la franja, no es de un solo uso | Modelo de datos: el código vence al terminar la reserva; CP-08 |
| Validación del ESP32 | Primero consulta a la nube por MQTT (espera 2,5 s); si no responde, usa la lista local | Tabla 3.4 (MQTT); UC10; CP-05; SLA-2 |
| Token del QR | Firmado con HMAC-SHA256 en el servidor | Tipos del frontend ("Token criptográfico HMAC"); HU-03 |
| Base de datos | PostgreSQL 16 con el esquema del informe | Sección 3, modelo de datos |
| Frontend | PWA (manifest + service worker) | Comparación de tecnologías (React, puntaje 4,60) |

## Qué hay en cada carpeta

- `server/src/qr.js`: firma y verificación del pase; ventana T-2 a T+60; rechazo de pase vencido, firma alterada, reserva sin pago o liberada.
- `server/src/acceso.js`: decisión de acceso compartida por la API y por el canal MQTT.
- `server/src/app.js`: API Express (login con JWT, reservas con HU-01, pase, validación de acceso).
- `server/src/repo.js`: consultas PostgreSQL con parámetros (sin concatenar texto, para evitar inyección SQL).
- `server/src/mqtt.js`: canal MQTT sobre TLS (temas de lista, consulta, respuesta y orden de luz).
- `server/src/index.js`: arranque; publica la lista del día cada 5 minutos y atiende las consultas del ESP32.
- `server/db/schema.sql`: tablas del informe en PostgreSQL 16.
- `server/scripts/crear-usuario.js`: crea usuarios con contraseña en hash.
- `firmware/esp32_cancha/esp32_cancha.ino`: firmware del ESP32 con lista local, consulta a la nube, apagado automático y orden manual de apagado.
- `src/services/apiClient.ts`: cliente de la API para el frontend. Reemplaza a `supabaseClient.ts`, que se eliminó.
- `supabase/schema.sql`: referencia histórica. El esquema vigente es `server/db/schema.sql`.
- `public/manifest.webmanifest`, `public/sw.js`, `public/icon.svg`: PWA instalable.

## Estado

Verificado en esta rama:
- [x] 16 pruebas automáticas pasan (`npm run test:server`): CP-08, HU-01, HU-03, firma alterada, pago pendiente, cancha incorrecta, pase de otro usuario.
- [x] El build del frontend (`vite build`) compila con el manifest y el service worker incluidos.
- [x] El chequeo de tipos del frontend (`tsc --noEmit`) pasa.
- [x] La web ya no usa Supabase: login y registro reales, reservas con pase generado por el servidor, luces del dueño por la API.

No verificado todavía (necesita el entorno real):
- [ ] PostgreSQL con el esquema real: `schema.sql` no se ha ejecutado contra un servidor.
- [ ] Broker Mosquitto con TLS 8883: el canal MQTT no se ha probado con un broker.
- [ ] Firmware: no se ha compilado con Arduino IDE ni cargado en un ESP32. El certificado de la CA y las credenciales deben completarse.
- [ ] Maqueta: CP-03, CP-04, CP-05, CP-08 y CP-10.

Pendiente de implementar:
- [ ] Migración de la web de Supabase a la API (`src/services/supabaseClient.ts` y los componentes que lo usan). Hoy el frontend sigue hablando directo con Supabase.
- [ ] Pago real con Webpay Plus. Hoy el pago es simulado y solo funciona con `PAGO_SIMULADO=true` en el servidor. Sin esa variable, la reserva queda pendiente de pago y no abre el acceso.
- [ ] Vista del dueño con todas las reservas del complejo: hoy cada usuario ve solo las suyas (`GET /api/reservas/mias`).
- [ ] Acceso rápido de demostración: entra a la interfaz sin token, así que no puede reservar. Para reservar hay que iniciar sesión con una cuenta real.
- [ ] Registro de eventos del ESP32 cuando actúa con la lista local: hoy el controlador no informa esos accesos a la nube.
- [ ] Cuentas de dueño: se crean con `server/scripts/crear-usuario.js`. Falta un flujo de administración.

## Cómo correr las pruebas

```bash
npm run test:server
```

No requiere dependencias nuevas en la raíz: usa el ejecutor de pruebas integrado de Node.js (v18+). La API necesita `cd server && npm install` antes de correr el servidor.

## Problemas que corrige respecto al código anterior

- Las políticas de Supabase permitían que cualquier visitante anónimo leyera todas las reservas, incluidos los códigos QR.
- `validateQRAccess` no revisaba la hora: concedía acceso a cualquier reserva pagada.
- El código QR era un texto guardado, sin firma.
- La contraseña de acceso era una simulación; ahora se guarda como hash scrypt.
