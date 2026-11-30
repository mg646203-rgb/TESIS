import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { crearApp } from '../src/app.js';
import { firmarPase } from '../src/qr.js';

const SECRETO_QR = 'qr-de-prueba';
const SECRETO_JWT = 'jwt-de-prueba';
const CANCHA = 'cancha-1';
const INICIO = new Date('2026-12-01T20:00:00-03:00');
const ahoraEnFranja = new Date(INICIO.getTime() + 10 * 60000);

function repoFalso({ reservas = {}, ocupada = false } = {}) {
  const eventos = [];
  return {
    eventos,
    async usuarioPorEmail() { return null; },
    async crearReserva() { return !ocupada; },
    async obtenerReserva(id) { return reservas[id] ?? null; },
    async listaDelDia() { return []; },
    async registrarEvento(e) { eventos.push(e); },
  };
}

function publicadorFalso() {
  const ordenes = [];
  return { ordenes, ordenarEncendido(o) { ordenes.push(o); } };
}

async function levantar(opciones) {
  const app = crearApp({ secretoQR: SECRETO_QR, secretoJWT: SECRETO_JWT, ahora: () => ahoraEnFranja, ...opciones });
  const servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return { base, cerrar: () => new Promise((r) => servidor.close(r)) };
}

const sesion = (rol = 'cliente', sub = 'usuario-1') =>
  `Bearer ${jwt.sign({ sub, rol }, SECRETO_JWT)}`;

test('crear reserva exige sesión', async () => {
  const { base, cerrar } = await levantar({ repo: repoFalso() });
  try {
    const r = await fetch(`${base}/api/reservas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idCancha: CANCHA, inicio: INICIO.toISOString() }),
    });
    assert.equal(r.status, 401);
  } finally { await cerrar(); }
});

test('crear reserva devuelve el pase y la ventana', async () => {
  const { base, cerrar } = await levantar({ repo: repoFalso() });
  try {
    const r = await fetch(`${base}/api/reservas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: sesion() },
      body: JSON.stringify({ idCancha: CANCHA, inicio: INICIO.toISOString() }),
    });
    const cuerpo = await r.json();
    assert.equal(r.status, 201);
    assert.ok(cuerpo.pase.includes('.'));
    assert.ok(cuerpo.encendidoDesde && cuerpo.apagadoEn);
  } finally { await cerrar(); }
});

test('una franja ocupada responde 409 (HU-01)', async () => {
  const { base, cerrar } = await levantar({ repo: repoFalso({ ocupada: true }) });
  try {
    const r = await fetch(`${base}/api/reservas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: sesion() },
      body: JSON.stringify({ idCancha: CANCHA, inicio: INICIO.toISOString() }),
    });
    assert.equal(r.status, 409);
  } finally { await cerrar(); }
});

test('un pase pagado abre el acceso, registra el evento y ordena encender', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const pase = firmarPase({ reservaId: id, inicio: INICIO }, SECRETO_QR);
  const repo = repoFalso({
    reservas: { [id]: { id, estado: 'confirmada', pagada: true, idCancha: CANCHA, dispositivo: 'ESP32-1', inicio: INICIO } },
  });
  const pub = publicadorFalso();
  const { base, cerrar } = await levantar({ repo, publicador: pub });
  try {
    const r = await fetch(`${base}/api/acceso/validar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: pase, idCancha: CANCHA }),
    });
    assert.equal(r.status, 200);
    assert.equal(repo.eventos.length, 1);
    assert.equal(repo.eventos[0].permitido, true);
    assert.equal(pub.ordenes.length, 1);
    assert.equal(pub.ordenes[0].dispositivo, 'ESP32-1');
  } finally { await cerrar(); }
});

test('un pase de otra cancha se rechaza y no enciende luces', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const pase = firmarPase({ reservaId: id, inicio: INICIO }, SECRETO_QR);
  const repo = repoFalso({
    reservas: { [id]: { id, estado: 'confirmada', pagada: true, idCancha: 'otra', dispositivo: 'ESP32-2', inicio: INICIO } },
  });
  const pub = publicadorFalso();
  const { base, cerrar } = await levantar({ repo, publicador: pub });
  try {
    const r = await fetch(`${base}/api/acceso/validar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: pase, idCancha: CANCHA }),
    });
    const cuerpo = await r.json();
    assert.equal(r.status, 403);
    assert.equal(cuerpo.motivo, 'cancha_incorrecta');
    assert.equal(pub.ordenes.length, 0);
  } finally { await cerrar(); }
});

test('no se puede ver el pase de otro usuario', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const repo = repoFalso({
    reservas: { [id]: { id, idUsuario: 'otro', idCancha: CANCHA, dispositivo: 'E', inicio: INICIO } },
  });
  const { base, cerrar } = await levantar({ repo });
  try {
    const r = await fetch(`${base}/api/reservas/${id}/pase`, { headers: { authorization: sesion('cliente', 'yo') } });
    assert.equal(r.status, 403);
  } finally { await cerrar(); }
});
