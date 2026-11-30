-- CanCha Smart-Complex: esquema PostgreSQL 16 según el informe (sección 3, modelo de datos).
-- Reemplaza el esquema de Supabase para el backend Node.js + Express.

CREATE TYPE estado_reserva AS ENUM ('bloqueada', 'confirmada', 'liberada');

CREATE TABLE usuario (
    id_usuario   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre       TEXT NOT NULL,
    email        TEXT NOT NULL UNIQUE,
    rol          TEXT NOT NULL CHECK (rol IN ('cliente', 'dueno')),
    clave_hash   TEXT,                    -- scrypt, ver src/auth.js
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cancha (
    id_cancha    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre       TEXT NOT NULL,
    id_dispositivo TEXT UNIQUE,           -- ej: 'ESP32-BABY1-SEC01'
    precio_hora  INTEGER NOT NULL DEFAULT 28000 CHECK (precio_hora >= 0)   -- CLP
);

-- Franja de una hora. El informe usa franjas fijas dentro del horario 08:00 - 23:00.
CREATE TABLE franja (
    id_franja    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_cancha    UUID NOT NULL REFERENCES cancha(id_cancha),
    inicio       TIMESTAMPTZ NOT NULL,
    fin          TIMESTAMPTZ NOT NULL,
    CHECK (fin = inicio + INTERVAL '60 minutes'),
    UNIQUE (id_cancha, inicio)           -- evita dos reservas para la misma franja (HU-01)
);

CREATE TABLE reserva (
    id_reserva   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_franja    UUID NOT NULL UNIQUE REFERENCES franja(id_franja),
    id_usuario   UUID NOT NULL REFERENCES usuario(id_usuario),
    fecha        DATE NOT NULL,
    estado       estado_reserva NOT NULL DEFAULT 'bloqueada',
    codigo_qr    TEXT NOT NULL UNIQUE,   -- token firmado con HMAC (server/src/qr.js)
    creada_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Relación 1:1 con la reserva (informe, modelo de datos PAGO).
CREATE TABLE pago (
    id_pago      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_reserva   UUID NOT NULL UNIQUE REFERENCES reserva(id_reserva),
    monto        INTEGER NOT NULL CHECK (monto >= 0),   -- CLP, sin decimales
    proveedor    TEXT NOT NULL DEFAULT 'webpay_plus',
    token_webpay TEXT UNIQUE,              -- token de la transacción Webpay
    codigo_autorizacion TEXT,
    pagado_en    TIMESTAMPTZ
);

-- Registro de accesos por QR, para la trazabilidad de CP-03 y CP-08.
CREATE TABLE evento_acceso (
    id_evento    BIGSERIAL PRIMARY KEY,
    id_cancha    UUID REFERENCES cancha(id_cancha),
    id_reserva   UUID REFERENCES reserva(id_reserva),
    permitido    BOOLEAN NOT NULL,
    motivo       TEXT NOT NULL,
    origen       TEXT NOT NULL CHECK (origen IN ('nube', 'lista_local')),
    ocurrido_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
