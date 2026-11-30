// Acceso a PostgreSQL (esquema en server/db/schema.sql).
// Todas las consultas usan parámetros ($1, $2...) para evitar inyección SQL (OWASP).

const CODIGO_UNICIDAD = '23505';

export function crearRepo(pool) {
  return {
    async usuarioPorEmail(email) {
      const { rows } = await pool.query(
        'SELECT id_usuario, rol, clave_hash FROM usuario WHERE email = $1',
        [email],
      );
      if (!rows[0]) return null;
      return { id: rows[0].id_usuario, rol: rows[0].rol, claveHash: rows[0].clave_hash };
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

    async obtenerReserva(id) {
      const { rows } = await pool.query(
        `SELECT r.id_reserva, r.estado, r.id_usuario, f.id_cancha, f.inicio,
                c.id_dispositivo,
                EXISTS (
                  SELECT 1 FROM pago p
                  WHERE p.id_reserva = r.id_reserva AND p.pagado_en IS NOT NULL
                ) AS pagada
           FROM reserva r
           JOIN franja f ON f.id_franja = r.id_franja
           JOIN cancha c ON c.id_cancha = f.id_cancha
          WHERE r.id_reserva = $1`,
        [id],
      );
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id_reserva,
        estado: r.estado,
        idUsuario: r.id_usuario,
        idCancha: r.id_cancha,
        inicio: r.inicio,
        dispositivo: r.id_dispositivo,
        pagada: r.pagada,
      };
    },

    /** Reservas confirmadas y pagadas de un día, con sus códigos, para sincronizar la lista local del ESP32. */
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

    async canchaPorDispositivo(dispositivo) {
      const { rows } = await pool.query(
        "SELECT id_cancha FROM cancha WHERE id_dispositivo = $1",
        [dispositivo],
      );
      return rows[0]?.id_cancha ?? null;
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
