// Cliente de la API de CanCha (server/src/app.js). Reemplaza al cliente de Supabase.
import { Complex, Court, Reservation } from '../types';

const BASE_API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';
const CLAVE_SESION = 'cancha_sesion';

export interface Sesion {
  token: string;
  rol: 'cliente' | 'dueno';
  nombre: string;
}

export class ErrorApi extends Error {
  status: number;
  constructor(mensaje: string, status: number) {
    super(mensaje);
    this.status = status;
  }
}

export function sesionActual(): Sesion | null {
  try {
    const guardada = localStorage.getItem(CLAVE_SESION);
    return guardada ? (JSON.parse(guardada) as Sesion) : null;
  } catch {
    return null;
  }
}

function guardarSesion(sesion: Sesion) {
  try {
    localStorage.setItem(CLAVE_SESION, JSON.stringify(sesion));
  } catch {
    // Sin almacenamiento disponible: la sesión dura solo mientras la página esté abierta.
  }
}

export function cerrarSesion() {
  try {
    localStorage.removeItem(CLAVE_SESION);
  } catch {
    // Nada que limpiar.
  }
}

async function pedir<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
  const sesion = sesionActual();
  const respuesta = await fetch(`${BASE_API}${ruta}`, {
    ...opciones,
    headers: {
      'content-type': 'application/json',
      ...(sesion ? { authorization: `Bearer ${sesion.token}` } : {}),
      ...(opciones.headers ?? {}),
    },
  });
  const cuerpo = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) {
    throw new ErrorApi((cuerpo as { error?: string }).error ?? `HTTP ${respuesta.status}`, respuesta.status);
  }
  return cuerpo as T;
}

export async function iniciarSesion(email: string, clave: string): Promise<Sesion> {
  const datos = await pedir<{ token: string; rol: Sesion['rol']; nombre: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, clave }),
  });
  const sesion = { token: datos.token, rol: datos.rol, nombre: datos.nombre };
  guardarSesion(sesion);
  return sesion;
}

export async function registrarCliente(nombre: string, email: string, clave: string): Promise<Sesion> {
  const datos = await pedir<{ token: string; rol: Sesion['rol']; nombre: string }>('/api/auth/registro', {
    method: 'POST',
    body: JSON.stringify({ nombre, email, clave }),
  });
  const sesion = { token: datos.token, rol: datos.rol, nombre: datos.nombre };
  guardarSesion(sesion);
  return sesion;
}

interface CanchaApi { id: string; nombre: string; dispositivo: string | null }

export async function obtenerCanchas(): Promise<CanchaApi[]> {
  return pedir<CanchaApi[]>('/api/canchas');
}

const formatoChile = (fecha: Date, opciones: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', ...opciones }).format(fecha);

interface ReservaApi {
  id: string;
  idCancha: string;
  canchaNombre: string;
  inicio: string;
  pase: string;
  pagada: boolean;
  estado: string;
  encendidoDesde: string;
  apagadoEn: string;
}

/** Convierte una reserva de la API al tipo que usa la interfaz. */
export function aReservaInterfaz(r: ReservaApi): Reservation {
  const inicio = new Date(r.inicio);
  const fin = new Date(inicio.getTime() + 60 * 60 * 1000);
  const hora = (d: Date) => formatoChile(d, { hour: '2-digit', minute: '2-digit', hour12: false });
  return {
    id: r.id,
    courtId: r.idCancha,
    complexId: 'cpx-baby-chillan',
    playerName: '',
    playerEmail: '',
    playerPhone: '',
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(inicio),
    timeSlot: `${hora(inicio)} - ${hora(fin)}`,
    basePrice: 0,
    finalPrice: 0,
    status: r.estado === 'liberada' ? 'cancelled' : 'confirmed',
    paid: r.pagada,
    paymentMethod: 'webpay_plus',
    qrAccessCode: r.pase,
    qrValidFrom: r.encendidoDesde,
    qrValidUntil: r.apagadoEn,
    lightsAutoEngaged: false,
    turnstilePassed: false,
    createdAt: r.inicio,
  };
}

export async function obtenerMisReservas(): Promise<Reservation[]> {
  const datos = await pedir<ReservaApi[]>('/api/reservas/mias');
  return datos.map(aReservaInterfaz);
}

export async function crearReserva(idCancha: string, inicio: Date): Promise<{ id: string; pase: string; encendidoDesde: string; apagadoEn: string }> {
  return pedir('/api/reservas', {
    method: 'POST',
    body: JSON.stringify({ idCancha, inicio: inicio.toISOString() }),
  });
}

/** Demo: marca la reserva como pagada. Solo funciona si el servidor tiene PAGO_SIMULADO=true. */
export async function pagoSimulado(idReserva: string, monto: number): Promise<void> {
  await pedir(`/api/pagos/simulado/${idReserva}`, { method: 'POST', body: JSON.stringify({ monto }) });
}

export async function cambiarLuz(idCancha: string, encender: boolean): Promise<void> {
  await pedir(`/api/canchas/${idCancha}/luz`, { method: 'POST', body: JSON.stringify({ encender }) });
}

/** Aplica los ids reales de la API a las canchas de la interfaz, en el mismo orden. */
export function aplicarCanchasApi(complejos: Complex[], canchas: CanchaApi[]): Complex[] {
  return complejos.map((c) => ({
    ...c,
    courts: c.courts.map((court: Court, indice) => {
      const real = canchas[indice];
      if (!real) return court;
      return {
        ...court,
        id: real.id,
        name: real.nombre,
        iot: { ...court.iot, deviceId: real.dispositivo ?? court.iot.deviceId },
      };
    }),
  }));
}

export interface ConfigPagos {
  webpay: boolean;
  simulado: boolean;
}

export async function obtenerConfigPagos(): Promise<ConfigPagos> {
  return pedir<ConfigPagos>('/api/pagos/config');
}

export async function iniciarWebpay(idReserva: string): Promise<{ url: string; token: string }> {
  return pedir('/api/pagos/webpay/iniciar', { method: 'POST', body: JSON.stringify({ idReserva }) });
}

/** Webpay exige enviar el token por un formulario POST a su propia dirección. */
export function redirigirAWebpay(url: string, token: string): void {
  const formulario = document.createElement('form');
  formulario.method = 'POST';
  formulario.action = url;
  const campo = document.createElement('input');
  campo.type = 'hidden';
  campo.name = 'token_ws';
  campo.value = token;
  formulario.appendChild(campo);
  document.body.appendChild(formulario);
  formulario.submit();
}

interface ReservaDuenoApi {
  id: string;
  estado: string;
  inicio: string;
  canchaNombre: string;
  jugador: string;
  email: string;
  pagada: boolean;
}

/** Reservas recientes del complejo, para el panel del dueño (solo con sesión de dueño). */
export async function obtenerReservasComplejo(): Promise<Reservation[]> {
  const datos = await pedir<ReservaDuenoApi[]>('/api/reservas/complejo');
  return datos.map((r) => {
    const base = aReservaInterfaz({
      id: r.id,
      idCancha: '',
      canchaNombre: r.canchaNombre,
      inicio: r.inicio,
      pase: '',
      pagada: r.pagada,
      estado: r.estado,
      encendidoDesde: r.inicio,
      apagadoEn: r.inicio,
    });
    return { ...base, playerName: r.jugador, playerEmail: r.email };
  });
}
