// Crea un usuario (cliente o dueño) con la contraseña guardada como hash.
// Uso: DATABASE_URL=... node scripts/crear-usuario.js correo@ejemplo.cl cliente|dueno "clave"
import pg from 'pg';
import { hashearClave } from '../src/auth.js';

const [email, rol, clave] = process.argv.slice(2);
if (!email || !['cliente', 'dueno'].includes(rol) || !clave) {
  console.error('Uso: node scripts/crear-usuario.js <email> <cliente|dueno> <clave>');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const claveHash = await hashearClave(clave);
await pool.query(
  `INSERT INTO usuario (nombre, email, rol, clave_hash) VALUES ($1, $2, $3, $4)`,
  [email.split('@')[0], email.trim().toLowerCase(), rol, claveHash],
);
console.log(`Usuario ${email} creado con rol ${rol}.`);
await pool.end();
