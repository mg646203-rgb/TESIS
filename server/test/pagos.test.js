import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { crearApp } from '../src/app.js';

const SECRETO_JWT = 'jwt-de-prueba';
const SECRETO_QR = 'qr-de-prueba';
const CANCHA = 'cancha-1';
const RESERVA = '11111111-2222-3333-4444-555555555555';
const FRONT = 'https://front.example';
const sesion = (sub = 'usuario-1', rol = 'cliente') => `Bearer ${jwt.sign({ sub, rol }, SECRETO_JWT)}`;

function repoPagos({ pagada = false, pagoRegistrado = null } = {}) {
  const llamadas = { confirmarPagoWebpay: [], registrarPagoPendiente: [] };
  const reserva = {
    id: RESERVA, idUsuario: 'usuario-1', idCancha: CANCHA, dispositivo: 'E1',
    inicio: new Date('2026-12-01T20:00:00-03:00'), precioHora: 28000, pagada, estado: 'bloqueada',
  };
  return {
    llamadas,
    async obtenerReserva(id) { return id === RESERVA ? reserva : null; },
    async canchaPorId(id) { return id === CANCHA ? { id, dispositivo: 'E1' } : null; },
    async registrarPagoPendiente(p) { llamadas.registrarPagoPendiente.push(p); },
    async pagoPorToken(token) { return token === 'tok-ok' ? (pagoRegistrado ?? { idReserva: RESERVA, monto: 28000, pagado: false }) : null; },
    async confirmarPagoWebpay(p) { llamadas.confirmarPagoWebpay.push(p); },
    async reservasTodas() { return [{ id: RESERVA, jugador: 'Ana', pagada: true }]; },
    async marcarPagada() {},
    async usuarioPorEmail() { return null; },
    async listarCanchas() { return []; },
    async reservasDeUsuario() { return []; },
  };
}

function webpayFalso({ respuesta }) {
  return {
    creado: [],
    async crear(ordenCompra, sesionId, monto, retorno) {
      this.creado.push({ ordenCompra, sesionId, monto, retorno });
      return { token: 'tok-ok', url: 'https://webpay.example/init' };
    },
    async confirmar() { return respuesta; },
  };
}

async function levantar(opciones) {
  const app = crearApp({ secretoQR: SECRETO_QR, secretoJWT: SECRETO_JWT, urlFrontend: FRONT, ...opciones });
  const servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  return { base: `http://127.0.0.1:${servidor.address().port}`, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('la configuración indica qué medios de pago están activos', async () => {
  const { base, cerrar } = await levantar({ repo: repoPagos(), webpay: webpayFalso({}), pagoSimuladoHabilitado: false });
  try {
    const cuerpo = await (await fetch(`${base}/api/pagos/config`)).json();
    assert.deepEqual(cuerpo, { webpay: true, simulado: false });
  } finally { await cerrar(); }
});

test('iniciar Webpay usa el precio de la cancha, no el que envía el navegador', async () => {
  const wp = webpayFalso({});
  const { base, cerrar } = await levantar({ repo: repoPagos(), webpay: wp });
  try {
    const r = await fetch(`${base}/api/pagos/webpay/iniciar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: sesion() },
      body: JSON.stringify({ idReserva: RESERVA, monto: 1 }),
    });
    const cuerpo = await r.json();
    assert.equal(r.status, 200);
    assert.equal(cuerpo.url, 'https://webpay.example/init');
    assert.equal(wp.creado[0].monto, 28000);
    assert.ok(wp.creado[0].ordenCompra.length <= 26);
  } finally { await cerrar(); }
});

test('iniciar Webpay para una reserva ajena o ya pagada se rechaza', async () => {
  const { base, cerrar } = await levantar({ repo: repoPagos({ pagada: true }), webpay: webpayFalso({}) });
  try {
    const ajena = await fetch(`${base}/api/pagos/webpay/iniciar`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: sesion('otro') },
      body: JSON.stringify({ idReserva: RESERVA }),
    });
    const pagada = await fetch(`${base}/api/pagos/webpay/iniciar`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: sesion() },
      body: JSON.stringify({ idReserva: RESERVA }),
    });
    assert.equal(ajena.status, 403);
    assert.equal(pagada.status, 409);
  } finally { await cerrar(); }
});

test('una transacción aprobada con el monto correcto confirma la reserva', async () => {
  const repo = repoPagos();
  const wp = webpayFalso({ respuesta: { status: 'AUTHORIZED', response_code: 0, amount: 28000, authorization_code: '1213' } });
  const { base, cerrar } = await levantar({ repo, webpay: wp });
  try {
    const r = await fetch(`${base}/api/pagos/webpay/retorno`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'token_ws=tok-ok',
    });
    assert.equal(r.status, 303);
    assert.match(r.headers.get('location'), /pago=ok/);
    assert.equal(repo.llamadas.confirmarPagoWebpay.length, 1);
    assert.equal(repo.llamadas.confirmarPagoWebpay[0].codigoAutorizacion, '1213');
  } finally { await cerrar(); }
});

test('una transacción con monto distinto no confirma la reserva', async () => {
  const repo = repoPagos();
  const wp = webpayFalso({ respuesta: { status: 'AUTHORIZED', response_code: 0, amount: 1000, authorization_code: '9' } });
  const { base, cerrar } = await levantar({ repo, webpay: wp });
  try {
    const r = await fetch(`${base}/api/pagos/webpay/retorno`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'token_ws=tok-ok',
    });
    assert.match(r.headers.get('location'), /pago=rechazado/);
    assert.equal(repo.llamadas.confirmarPagoWebpay.length, 0);
  } finally { await cerrar(); }
});

test('si el cliente cancela en Webpay, vuelve con estado cancelado', async () => {
  const { base, cerrar } = await levantar({ repo: repoPagos(), webpay: webpayFalso({}) });
  try {
    const r = await fetch(`${base}/api/pagos/webpay/retorno`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'TBK_TOKEN=abc',
    });
    assert.match(r.headers.get('location'), /pago=cancelado/);
  } finally { await cerrar(); }
});

test('el listado del dueño solo está disponible para el dueño', async () => {
  const { base, cerrar } = await levantar({ repo: repoPagos() });
  try {
    const cliente = await fetch(`${base}/api/reservas/complejo`, { headers: { authorization: sesion('x', 'cliente') } });
    const dueno = await fetch(`${base}/api/reservas/complejo`, { headers: { authorization: sesion('d', 'dueno') } });
    assert.equal(cliente.status, 403);
    assert.equal(dueno.status, 200);
    assert.equal((await dueno.json())[0].jugador, 'Ana');
  } finally { await cerrar(); }
});
