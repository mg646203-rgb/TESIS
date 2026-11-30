// Acceso a PostgreSQL (esquema en server/db/schema.sql).
// Todas las consultas usan parámetros ($1, $2...) para evitar inyección SQL (OWASP).

const CODIGO_UNICIDAD = '23505';

const SQL_RESERVA_BASE = `
  SELECT r.id_reserva, r.estado, r.id_usuario, r.codigo_qr,
         f.id_cancha, f.inicio, c.id_dispositivo, c.nombre AS cancha_nombre, c.precio_hora,
         EXISTS (
           SELECT 1 FROM pago p
           WHERE p.id_reserva = r.id_reserva AND p.pagado_en IS NOT NULL
         ) AS pagada
    FROM reserva r
    JOIN franja f ON f.id_franja = r.id_franja
    JOIN cancha c ON c.id_cancha = f.id_cancha`;

function aReserva(r) {
  return {
    id: r.id_reserva,
    estado: r.estado,
    idUsuario: r.id_usuario,
    idCancha: r.id_cancha,
    canchaNombre: r.cancha_nombre,
    precioHora: r.precio_hora,
    inicio: r.inicio,
    dispositivo: r.id_dispositivo,
    pagada: r.pagada,
    pase: r.codigo_qr,
  };
}

export function crearRepo(pool) {
  return {
    async usuarioPorEmail(email) {
      const { rows } = await pool.query(
        'SELECT id_usuario, nombre, rol, clave_hash FROM usuario WHERE email = $1',
        [email],
      );
      if (!rows[0]) return null;
      return {
        id: rows[0].id_usuario,
        nombre: rows[0].nombre,
        rol: rows[0].rol,
        claveHash: rows[0].clave_hash,
      };
    },

    /** Devuelve false si el correo ya existe. */
    async crearCliente({ nombre, email, claveHash }) {
      try {
        await pool.query(
          `INSERT INTO usuario (nombre, email, rol, clave_hash) VALUES ($1, $2, 'cliente', $3)`,
          [nombre, email, claveHash],
        );
        return true;
      } catch (err) {
        if (err.code === CODIGO_UNICIDAD) return false;
        throw err;
      }
    },

    /** Devuelve false si la franja ya tiene reserva (HU-01). */
    async crearReserva({ id, idCancha, idUsuario, inicio, codigoQr }) {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const { rows } = await cliente.query(
          `INSERT INTO franja (id_cancha, inicio, fin)
           VALUES ($1, $2, $2::timestamptz + INTERVAL '60 minutes')
           ON CONFLICT (id_cancha, inicio) DO UPDATE SET inicio = EXCLUDED.inicio
           RETURNING id_franja`,
          [idCancha, inicio],
        );
        await cliente.query(
          `INSERT INTO reserva (id_reserva, id_franja, id_usuario, fecha, estado, codigo_qr)
           VALUES ($1, $2, $3, $4::date, 'bloqueada', $5)`,
          [id, rows[0].id_franja, idUsuario, inicio, codigoQr],
        );
        await cliente.query('COMMIT');
        return true;
      } catch (err) {
        await cliente.query('ROLLBACK');
        if (err.code === CODIGO_UNICIDAD) return false;
        throw err;
      } finally {
        cliente.release();
      }
    },

    async marcarPagada(idReserva, monto) {
      await pool.query(
        `INSERT INTO pago (id_reserva, monto, proveedor, pagado_en)
         VALUES ($1, $2, 'simulado', now())
         ON CONFLICT (id_reserva) DO UPDATE SET pagado_en = now(), proveedor = 'simulado'`,
        [idReserva, monto],
      );
      await pool.query(`UPDATE reserva SET estado = 'confirmada' WHERE id_reserva = $1`, [idReserva]);
    },

    async obtenerReserva(id) {
      const { rows } = await pool.query(`${SQL_RESERVA_BASE} WHERE r.id_reserva = $1`, [id]);
      return rows[0] ? aReserva(rows[0]) : null;
    },

    async reservasDeUsuario(idUsuario) {
      const { rows } = await pool.query(
        `${SQL_RESERVA_BASE} WHERE r.id_usuario = $1 ORDER BY f.inicio DESC LIMIT 100`,
        [idUsuario],
      );
      return rows.map(aReserva);
    },

    async listarCanchas() {
      const { rows } = await pool.query(
        `SELECT id_cancha, nombre, id_dispositivo FROM cancha ORDER BY nombre`,
      );
      return rows.map((c) => ({ id: c.id_cancha, nombre: c.nombre, dispositivo: c.id_dispositivo }));
    },

    async canchaPorId(id) {
      const { rows } = await pool.query(
        'SELECT id_cancha, id_dispositivo FROM cancha WHERE id_cancha = $1',
        [id],
      );
      return rows[0] ? { id: rows[0].id_cancha, dispositivo: rows[0].id_dispositivo } : null;
    },

    async canchaPorDispositivo(dispositivo) {
      const { rows } = await pool.query(
        'SELECT id_cancha FROM cancha WHERE id_dispositivo = $1',
        [dispositivo],
      );
      return rows[0]?.id_cancha ?? null;
    },

    /** Reservas pagadas y no liberadas de un rango de fechas, para la lista local del ESP32. */
    async listaDelDia(desde, hasta) {
      const { rows } = await pool.query(
        `SELECT r.codigo_qr, f.inicio, c.id_dispositivo
           FROM reserva r
           JOIN franja f ON f.id_franja = r.id_franja
           JOIN cancha c ON c.id_cancha = f.id_cancha
          WHERE f.inicio >= $1 AND f.inicio < $2
            AND r.estado <> 'liberada'
            AND EXISTS (SELECT 1 FROM pago p WHERE p.id_reserva = r.id_reserva AND p.pagado_en IS NOT NULL)`,
        [desde, hasta],
      );
      return rows.map((r) => ({
        dispositivo: r.id_dispositivo,
        codigo: r.codigo_qr,
        inicio: r.inicio,
      }));
    },

    /** Reservas recientes del complejo, para el panel del dueño. */
    async reservasTodas() {
      const { rows } = await pool.query(
        `SELECT r.id_reserva, r.estado, f.inicio, c.nombre AS cancha_nombre,
                u.nombre AS jugador, u.email,
                EXISTS (SELECT 1 FROM pago p WHERE p.id_reserva = r.id_reserva AND p.pagado_en IS NOT NULL) AS pagada
           FROM reserva r
           JOIN franja f ON f.id_franja = r.id_franja
           JOIN cancha c ON c.id_cancha = f.id_cancha
           JOIN usuario u ON u.id_usuario = r.id_usuario
          ORDER BY f.inicio DESC LIMIT 200`,
      );
      return rows.map((x) => ({
        id: x.id_reserva,
        estado: x.estado,
        inicio: x.inicio,
        canchaNombre: x.cancha_nombre,
        jugador: x.jugador,
        email: x.email,
        pagada: x.pagada,
      }));
    },

    async registrarPagoPendiente({ idReserva, monto, token }) {
      await pool.query(
        `INSERT INTO pago (id_reserva, monto, proveedor, token_webpay)
         VALUES ($1, $2, 'webpay_plus', $3)
         ON CONFLICT (id_reserva) DO UPDATE SET monto = EXCLUDED.monto, token_webpay = EXCLUDED.token_webpay`,
        [idReserva, monto, token],
      );
    },

    /** Pago asociado a un token de Webpay, o null. */
    async pagoPorToken(token) {
      const { rows } = await pool.query(
        'SELECT id_reserva, monto, pagado_en FROM pago WHERE token_webpay = $1',
        [token],
      );
      if (!rows[0]) return null;
      return { idReserva: rows[0].id_reserva, monto: rows[0].monto, pagado: rows[0].pagado_en !== null };
    },

    async confirmarPagoWebpay({ token, codigoAutorizacion }) {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const { rows } = await cliente.query(
          `UPDATE pago SET pagado_en = now(), codigo_autorizacion = $2
            WHERE token_webpay = $1 RETURNING id_reserva`,
          [token, codigoAutorizacion],
        );
        if (rows[0]) {
          await cliente.query(`UPDATE reserva SET estado = 'confirmada' WHERE id_reserva = $1`, [rows[0].id_reserva]);
        }
        await cliente.query('COMMIT');
      } catch (err) {
        await cliente.query('ROLLBACK');
        throw err;
      } finally {
        cliente.release();
      }
    },

    async registrarEvento({ idCancha, idReserva, permitido, motivo, origen }) {
      await pool.query(
        `INSERT INTO evento_acceso (id_cancha, id_reserva, permitido, motivo, origen)
         VALUES ($1, $2, $3, $4, $5)`,
        [idCancha, idReserva, permitido, motivo, origen],
      );
    },
  };
}
