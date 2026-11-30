import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firmarPase, leerPase, validarAcceso, ventanaReserva } from '../src/qr.js';

const SECRETO = 'secreto-de-prueba';
const RESERVA_ID = '11111111-2222-3333-4444-555555555555';
const INICIO = new Date('2026-12-01T20:00:00-03:00');
const token = firmarPase({ reservaId: RESERVA_ID, inicio: INICIO }, SECRETO);
const reservaPagada = { id: RESERVA_ID, estado: 'confirmada', pagada: true };
const minuto = (n) => new Date(INICIO.getTime() + n * 60000);

test('la ventana va de T-2 a T+60 minutos', () => {
  const { encendidoDesde, apagadoEn } = ventanaReserva(INICIO);
  assert.equal(encendidoDesde.getTime(), minuto(-2).getTime());
  assert.equal(apagadoEn.getTime(), minuto(60).getTime());
});

test('un pase válido abre el acceso dentro de la ventana', () => {
  const r = validarAcceso({ token, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(10) });
  assert.equal(r.permitir, true);
  assert.equal(r.motivo, 'ok');
});

test('el pase no es de un solo uso: sirve en cualquier momento de la franja', () => {
  const primera = validarAcceso({ token, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(5) });
  const segunda = validarAcceso({ token, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(50) });
  assert.equal(primera.permitir, true);
  assert.equal(segunda.permitir, true);
});

test('un pase vencido se rechaza (CP-08)', () => {
  const r = validarAcceso({ token, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(61) });
  assert.equal(r.permitir, false);
  assert.equal(r.motivo, 'pase_vencido');
});

test('antes de T-2 minutos no se abre', () => {
  const r = validarAcceso({ token, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(-3) });
  assert.equal(r.permitir, false);
  assert.equal(r.motivo, 'aun_no_inicia');
});

test('un token alterado se rechaza por firma inválida', () => {
  const [payload, firma] = token.split('.');
  const otro = Buffer.from(`${RESERVA_ID}.${INICIO.getTime() + 3600000}`).toString('base64url');
  const r = validarAcceso({ token: `${otro}.${firma}`, secreto: SECRETO, reserva: reservaPagada, ahora: minuto(10) });
  assert.equal(r.permitir, false);
  assert.equal(r.motivo, 'firma_invalida');
  assert.ok(payload);
});

test('un token firmado con otro secreto se rechaza', () => {
  const r = validarAcceso({ token, secreto: 'otro', reserva: reservaPagada, ahora: minuto(10) });
  assert.equal(r.motivo, 'firma_invalida');
});

test('una reserva sin pago no abre el acceso', () => {
  const r = validarAcceso({
    token, secreto: SECRETO,
    reserva: { ...reservaPagada, pagada: false },
    ahora: minuto(10),
  });
  assert.equal(r.motivo, 'pago_pendiente');
});

test('una reserva liberada o inexistente no abre el acceso', () => {
  const liberada = validarAcceso({
    token, secreto: SECRETO,
    reserva: { ...reservaPagada, estado: 'liberada' },
    ahora: minuto(10),
  });
  const inexistente = validarAcceso({ token, secreto: SECRETO, reserva: null, ahora: minuto(10) });
  assert.equal(liberada.motivo, 'reserva_liberada');
  assert.equal(inexistente.motivo, 'reserva_no_existe');
});

test('un formato malo se rechaza sin lanzar error', () => {
  assert.equal(leerPase('basura', SECRETO).motivo, 'formato_invalido');
  assert.equal(leerPase('', SECRETO).motivo, 'formato_invalido');
});
