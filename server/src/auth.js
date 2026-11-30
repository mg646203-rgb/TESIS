// Contraseñas y tokens de sesión (JWT), sin dependencias extra.
// Las contraseñas se guardan con scrypt (módulo crypto de Node), nunca en texto plano.

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

export async function hashearClave(clave) {
  const sal = randomBytes(16).toString('hex');
  const derivada = await scrypt(clave, sal, 64);
  return `${sal}:${derivada.toString('hex')}`;
}

export async function verificarClave(clave, guardado) {
  if (!guardado || !guardado.includes(':')) return false;
  const [sal, hashHex] = guardado.split(':');
  const esperado = Buffer.from(hashHex, 'hex');
  const obtenido = await scrypt(clave, sal, esperado.length);
  return esperado.length === obtenido.length && timingSafeEqual(esperado, obtenido);
}
