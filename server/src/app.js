// API HTTP de CanCha Smart-Complex (Express). Ver CAMBIOS.md para la correspondencia con el informe.
//
// Endpoints:
//   GET  /api/salud
//   POST /api/auth/login            -> JWT para cliente o dueño
//   POST /api/reservas              -> crea franja + reserva bloqueada, devuelve el pase QR (HU-01)
//   GET  /api/reservas/:id/pase     -> pase QR de una reserva propia
//   POST /api/acceso/validar        -> lectura de pase desde la web o un lector HTTP (HU-03, HU-06)

import { randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { verificarClave } from './auth.js';
import { decidirAcceso } from './acceso.js';
import { firmarPase, ventanaReserva } from './qr.js';

export function crearApp({
  repo,
  secretoQR,
  secretoJWT,
  publicador = null,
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

  app.get('/api/salud', (_req, res) => res.json({ ok: true }));

  app.post('/api/auth/login', async (req, res) => {
    const { email, clave } = req.body ?? {};
    if (typeof email !== 'string' || typeof clave !== 'string') {
      return res.status(400).json({ error: 'datos_incompletos' });
    }
    const usuario = await repo.usuarioPorEmail(email.trim().toLowerCase());
    const valida = usuario && (await verificarClave(clave, usuario.claveHash));
    if (!valida) return res.status(401).json({ error: 'credenciales_invalidas' });

    const sesion = jwt.sign({ sub: usuario.id, rol: usuario.rol }, secretoJWT, { expiresIn: '12h' });
    return res.json({ token: sesion, rol: usuario.rol });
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

    const id = randomUUID();
    const codigoQr = firmarPase({ reservaId: id, inicio: inicioFecha }, secretoQR);
    const creada = await repo.crearReserva({
      id,
      idCancha,
      idUsuario: req.usuario.sub,
      inicio: inicioFecha,
      codigoQr,
    });
    // Violación de unicidad de franja: otra reserva ya ocupa ese horario (HU-01).
    if (!creada) return res.status(409).json({ error: 'franja_ocupada' });

    return res.status(201).json({ id, pase: codigoQr, ...ventanaReserva(inicioFecha) });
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
      publicador.ordenarEncendido({
        dispositivo: decision.reserva.dispositivo,
        apagadoEn: decision.apagadoEn,
      });
    }

    return res.status(decision.permitir ? 200 : 403).json({
      permitir: decision.permitir,
      motivo: decision.motivo,
      apagadoEn: decision.apagadoEn ?? null,
    });
  });

  return app;
}
