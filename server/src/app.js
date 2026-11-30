// API HTTP de CanCha Smart-Complex (Express). Ver CAMBIOS.md para la correspondencia con el informe.
//
//   GET  /api/salud
//   GET  /api/canchas                        público: canchas del complejo
//   POST /api/auth/registro                  crea cliente
//   POST /api/auth/login                     JWT para cliente o dueño
//   GET  /api/pagos/config                   qué medios de pago están activos
//   POST /api/reservas                       franja + reserva bloqueada + pase QR (HU-01)
//   GET  /api/reservas/mias                  reservas del usuario con sesión
//   GET  /api/reservas/complejo              dueño: reservas recientes del complejo
//   GET  /api/reservas/:id/pase              pase de una reserva propia (o cualquiera si es dueño)
//   POST /api/pagos/webpay/iniciar           cliente: crea la transacción Webpay y devuelve la URL
//   POST /api/pagos/webpay/retorno           Webpay vuelve aquí tras el pago (formulario POST)
//   POST /api/pagos/simulado/:id             SOLO si PAGO_SIMULADO=true; para demos sin Webpay
//   POST /api/acceso/validar                 lectura de pase por HTTP (HU-03, HU-06)
//   POST /api/canchas/:id/luz                dueño: encender o apagar manualmente

import { randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { hashearClave, verificarClave } from './auth.js';
import { decidirAcceso } from './acceso.js';
import { firmarPase, ventanaReserva } from './qr.js';

const MS_HORA = 60 * 60 * 1000;

export function crearApp({
  repo,
  secretoQR,
  secretoJWT,
  publicador = null,
  webpay = null,
  urlFrontend = 'http://localhost:5173',
  pagoSimuladoHabilitado = false,
  ahora = () => new Date(),
}) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  function requerirSesion(req, res, next) {
    const cabecera = req.headers.authorization ?? '';
    const token = cabecera.startsWith('Bearer ') ? cabecera.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'no_autorizado' });
    try {
      req.usuario = jwt.verify(token, secretoJWT);
      return next();
    } catch {
      return res.status(401).json({ error: 'sesion_invalida' });
    }
  }

  function requerirDueno(req, res, next) {
    if (req.usuario?.rol !== 'dueno') return res.status(403).json({ error: 'solo_dueno' });
    return next();
  }

  const sesionPara = (usuario) =>
    jwt.sign({ sub: usuario.id, rol: usuario.rol }, secretoJWT, { expiresIn: '12h' });

  app.get('/api/salud', (_req, res) => res.json({ ok: true }));

  app.get('/api/canchas', async (_req, res) => {
    res.json(await repo.listarCanchas());
  });

  app.post('/api/auth/registro', async (req, res) => {
    const { nombre, email, clave } = req.body ?? {};
    if (typeof nombre !== 'string' || typeof email !== 'string' || typeof clave !== 'string' || clave.length < 8) {
      return res.status(400).json({ error: 'datos_incompletos_o_clave_corta' });
    }
    const claveHash = await hashearClave(clave);
    const creado = await repo.crearCliente({
      nombre: nombre.trim(),
      email: email.trim().toLowerCase(),
      claveHash,
    });
    if (!creado) return res.status(409).json({ error: 'correo_registrado' });
    const usuario = await repo.usuarioPorEmail(email.trim().toLowerCase());
    return res.status(201).json({ token: sesionPara(usuario), rol: usuario.rol, nombre: usuario.nombre });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, clave } = req.body ?? {};
    if (typeof email !== 'string' || typeof clave !== 'string') {
      return res.status(400).json({ error: 'datos_incompletos' });
    }
    const usuario = await repo.usuarioPorEmail(email.trim().toLowerCase());
    const valida = usuario && (await verificarClave(clave, usuario.claveHash));
    if (!valida) return res.status(401).json({ error: 'credenciales_invalidas' });
    return res.json({ token: sesionPara(usuario), rol: usuario.rol, nombre: usuario.nombre });
  });

  app.get('/api/pagos/config', (_req, res) => {
    res.json({ webpay: Boolean(webpay), simulado: pagoSimuladoHabilitado });
  });

  app.get('/api/reservas/mias', requerirSesion, async (req, res) => {
    const reservas = await repo.reservasDeUsuario(req.usuario.sub);
    res.json(reservas.map((r) => ({ ...r, ...ventanaReserva(r.inicio), inicio: r.inicio.toISOString() })));
  });

  app.get('/api/reservas/complejo', requerirSesion, requerirDueno, async (_req, res) => {
    res.json(await repo.reservasTodas());
  });

  app.post('/api/reservas', requerirSesion, async (req, res) => {
    const { idCancha, inicio } = req.body ?? {};
    if (typeof idCancha !== 'string' || typeof inicio !== 'string') {
      return res.status(400).json({ error: 'datos_incompletos' });
    }
    const inicioFecha = new Date(inicio);
    if (Number.isNaN(inicioFecha.getTime())) {
      return res.status(400).json({ error: 'inicio_invalido' });
    }
    if (!(await repo.canchaPorId(idCancha))) {
      return res.status(404).json({ error: 'cancha_no_existe' });
    }

    const id = randomUUID();
    const codigoQr = firmarPase({ reservaId: id, inicio: inicioFecha }, secretoQR);
    const creada = await repo.crearReserva({
      id, idCancha, idUsuario: req.usuario.sub, inicio: inicioFecha, codigoQr,
    });
    // Violación de unicidad de franja: otra reserva ya ocupa ese horario (HU-01).
    if (!creada) return res.status(409).json({ error: 'franja_ocupada' });

    return res.status(201).json({ id, pase: codigoQr, inicio: inicioFecha.toISOString(), ...ventanaReserva(inicioFecha) });
  });

  // Webpay: el monto lo fija el servidor según la cancha; el navegador no lo elige.
  app.post('/api/pagos/webpay/iniciar', requerirSesion, async (req, res) => {
    if (!webpay) return res.status(404).json({ error: 'webpay_no_disponible' });
    const reserva = await repo.obtenerReserva(req.body?.idReserva ?? '');
    if (!reserva) return res.status(404).json({ error: 'no_encontrada' });
    if (reserva.idUsuario !== req.usuario.sub) return res.status(403).json({ error: 'no_autorizado' });
    if (reserva.pagada) return res.status(409).json({ error: 'ya_pagada' });

    // Orden de compra: máximo 26 caracteres, única por reserva.
    const ordenCompra = `R${reserva.id.replace(/-/g, '').slice(0, 25)}`;
    const retorno = `${publicUrl(req)}/api/pagos/webpay/retorno`;
    const transaccion = await webpay.crear(ordenCompra, reserva.id, reserva.precioHora, retorno);
    await repo.registrarPagoPendiente({ idReserva: reserva.id, monto: reserva.precioHora, token: transaccion.token });
    return res.json({ url: transaccion.url, token: transaccion.token });
  });

  // Webpay vuelve aquí con un formulario POST. Confirma la transacción y redirige al frontend.
  app.post('/api/pagos/webpay/retorno', express.urlencoded({ extended: false }), async (req, res) => {
    const tokenWs = req.body?.token_ws;
    if (!webpay) return res.status(404).end();
    if (!tokenWs) return res.redirect(303, `${urlFrontend}/?pago=cancelado`);

    const pago = await repo.pagoPorToken(tokenWs);
    if (!pago) return res.redirect(303, `${urlFrontend}/?pago=rechazado`);
    if (pago.pagado) return res.redirect(303, `${urlFrontend}/?pago=ok&reserva=${pago.idReserva}`);

    let resultado;
    try {
      resultado = await webpay.confirmar(tokenWs);
    } catch (err) {
      console.error('[Webpay] Error al confirmar:', err?.message ?? err);
      return res.redirect(303, `${urlFrontend}/?pago=rechazado`);
    }

    const aprobada = resultado?.status === 'AUTHORIZED'
      && resultado?.response_code === 0
      && Number(resultado?.amount) === Number(pago.monto);
    if (aprobada) {
      await repo.confirmarPagoWebpay({
        token: tokenWs,
        codigoAutorizacion: String(resultado.authorization_code ?? ''),
      });
    }
    const estado = aprobada ? 'ok' : 'rechazado';
    return res.redirect(303, `${urlFrontend}/?pago=${estado}&reserva=${pago.idReserva}`);
  });

  // Pago simulado: solo para demos. Con Webpay activo no debe usarse.
  app.post('/api/pagos/simulado/:id', requerirSesion, async (req, res) => {
    if (!pagoSimuladoHabilitado) return res.status(404).json({ error: 'no_disponible' });
    const reserva = await repo.obtenerReserva(req.params.id);
    if (!reserva) return res.status(404).json({ error: 'no_encontrada' });
    if (reserva.idUsuario !== req.usuario.sub) return res.status(403).json({ error: 'no_autorizado' });
    await repo.marcarPagada(reserva.id, reserva.precioHora);
    return res.json({ ok: true, proveedor: 'simulado' });
  });

  app.get('/api/reservas/:id/pase', requerirSesion, async (req, res) => {
    const reserva = await repo.obtenerReserva(req.params.id);
    if (!reserva) return res.status(404).json({ error: 'no_encontrada' });
    if (reserva.idUsuario !== req.usuario.sub && req.usuario.rol !== 'dueno') {
      return res.status(403).json({ error: 'no_autorizado' });
    }
    return res.json({
      id: reserva.id,
      pase: firmarPase({ reservaId: reserva.id, inicio: reserva.inicio }, secretoQR),
      ...ventanaReserva(reserva.inicio),
    });
  });

  app.post('/api/acceso/validar', async (req, res) => {
    const { token, idCancha } = req.body ?? {};
    if (typeof token !== 'string' || typeof idCancha !== 'string') {
      return res.status(400).json({ error: 'datos_incompletos' });
    }
    const decision = await decidirAcceso({
      repo, secretoQR, token, idCancha, ahora: ahora(), origen: 'nube',
    });
    if (decision.permitir && publicador && decision.reserva) {
      publicador.ordenarEncendido({ dispositivo: decision.reserva.dispositivo, apagadoEn: decision.apagadoEn });
    }
    return res.status(decision.permitir ? 200 : 403).json({
      permitir: decision.permitir,
      motivo: decision.motivo,
      apagadoEn: decision.apagadoEn ?? null,
    });
  });

  // Control manual del dueño (override). Encender dura una hora por defecto.
  app.post('/api/canchas/:id/luz', requerirSesion, requerirDueno, async (req, res) => {
    const { encender } = req.body ?? {};
    if (typeof encender !== 'boolean') return res.status(400).json({ error: 'datos_incompletos' });
    const cancha = await repo.canchaPorId(req.params.id);
    if (!cancha) return res.status(404).json({ error: 'cancha_no_existe' });
    if (publicador) {
      if (encender) {
        publicador.ordenarEncendido({
          dispositivo: cancha.dispositivo,
          apagadoEn: new Date(ahora().getTime() + MS_HORA),
        });
      } else {
        publicador.ordenarApagado({ dispositivo: cancha.dispositivo });
      }
    }
    return res.json({ ok: true, encendida: encender });
  });

  return app;
}

/** Dirección pública de esta API (para que Webpay pueda volver). Se toma de PUBLIC_API_URL o del host de la petición. */
function publicUrl(req) {
  return (process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
