# Cambios para cumplir el informe de tesis

Esta rama (`informe-arquitectura`) lleva el prototipo a la arquitectura descrita en el informe EV2.
Cada cambio indica la sección del informe que lo respalda.

## Decisiones tomadas

| Tema | Decisión | Respaldo en el informe |
|---|---|---|
| Hora de apagado | 60 min desde el inicio (55 min de partido + 5 min de despeje) | Normas del recinto |
| Encendido | T - 2 min, igual que el ticket web | Ticket web "Encendido automático (T - 2 min)" |
| Validez del QR | Dura toda la franja, no es de un solo uso | Modelo de datos; CP-08 |
| Validación del ESP32 | Primero consulta a la nube por MQTT (espera 2,5 s); si no responde, usa la lista local | Tabla 3.4 (MQTT); UC10; CP-05; SLA-2 |
| Token del QR | Firmado con HMAC-SHA256 en el servidor | Tipos del frontend ("Token criptográfico HMAC"); HU-03 |
| Base de datos | PostgreSQL 16 con el esquema del informe | Sección 3, modelo de datos |
| Frontend | PWA (manifest + service worker), sin Supabase | Comparación de tecnologías (React, puntaje 4,60) |
| Pago | Webpay Plus con el SDK oficial de Transbank (ambiente de integración por defecto) | Tabla de decisiones de pago (Webpay Plus vs Mercado Pago) |

## Qué hay en cada carpeta

- `server/src/qr.js`: firma y verificación del pase; ventana T-2 a T+60; rechazo de pase vencido, firma alterada, reserva sin pago o liberada.
- `server/src/acceso.js`: decisión de acceso compartida por la API y por el canal MQTT.
- `server/src/app.js`: API Express (login JWT, reservas con HU-01, pago Webpay, listado del dueño, pase, validación de acceso, luces manuales).
- `server/src/webpay.js`: adaptador del SDK oficial `transbank-sdk`.
- `server/src/repo.js`: consultas PostgreSQL con parámetros (sin concatenar texto, para evitar inyección SQL).
- `server/src/mqtt.js`: canal MQTT sobre TLS (lista del día, consulta, respuesta, orden de luz, eventos del ESP32).
- `server/src/index.js`: arranque; publica la lista del día cada 5 minutos y atiende consultas y eventos del ESP32.
- `server/db/schema.sql`: tablas del informe en PostgreSQL 16.
- `server/scripts/crear-usuario.js`: crea usuarios con contraseña en hash.
- `firmware/esp32_cancha/esp32_cancha.ino`: firmware con lista local, consulta a la nube, apagado automático, orden manual de apagado y reporte de accesos locales.
- `src/services/apiClient.ts`: cliente de la API para el frontend.
- `public/manifest.webmanifest`, `public/sw.js`, `public/icon.svg`: PWA instalable.

## Estado

Verificado en esta rama:
- [x] 27 pruebas automáticas del servidor pasan (`npm run test:server`).
- [x] El chequeo de tipos del frontend (`tsc --noEmit`) pasa.
- [x] El build del frontend (`vite build`) compila, con manifest y service worker incluidos.
- [x] La web ya no usa Supabase: login y registro reales, reservas con pase generado por el servidor, pago Webpay, listado del dueño y luces del dueño por la API.
- [x] El firmware reporta a la nube los accesos resueltos con la lista local.

No verificado todavía (necesita el entorno real):
- [ ] PostgreSQL con el esquema real: `schema.sql` no se ha ejecutado contra un servidor.
- [ ] Broker Mosquitto con TLS 8883: el canal MQTT no se ha probado con un broker.
- [ ] Webpay: la integración se probó con pruebas unitarias del flujo, no contra el ambiente de integración de Transbank. Los nombres de los campos de la respuesta (`status`, `response_code`, `amount`, `authorization_code`) deben confirmarse con la primera transacción de prueba.
- [ ] Firmware: no se ha compilado con Arduino IDE ni cargado en un ESP32. Faltan el certificado de la CA, la red WiFi y las credenciales MQTT.
- [ ] Maqueta: CP-03, CP-04, CP-05, CP-08 y CP-10.

Pendiente fuera de este código:
- [ ] Producción de Webpay: requiere credenciales de Transbank (`WEBPAY_AMBIENTE=produccion`, `WEBPAY_COMMERCE_CODE`, `WEBPAY_API_KEY`) y una URL pública HTTPS para `PUBLIC_API_URL`.
- [ ] Administración de cuentas de dueño: hoy se crean con `server/scripts/crear-usuario.js`.

Migración de base de datos: el esquema agrega `precio_hora` a `cancha` y `token_webpay` a `pago`. Si ya se aplicó una versión anterior, recrear la base en desarrollo.

## Cómo correr las pruebas

```bash
npm run test:server
```

No requiere dependencias nuevas en la raíz. El servidor necesita `cd server && npm install`.

## Problemas que corrige respecto al código anterior

- Las políticas de Supabase permitían que cualquier visitante anónimo leyera todas las reservas, incluidos los códigos QR.
- `validateQRAccess` no revisaba la hora: concedía acceso a cualquier reserva pagada.
- El código QR era un texto guardado, sin firma.
- El navegador generaba el código del pase y marcaba la reserva como pagada.
- La contraseña era una simulación; ahora se guarda como hash scrypt.
- `supabase/schema.sql` queda como referencia histórica. El esquema vigente es `server/db/schema.sql`.
