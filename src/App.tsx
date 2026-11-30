import React, { useState, useEffect } from 'react';
import { UserRole, Complex, Court, WeatherCondition, Reservation, ITILIncident } from './types';
import { MOCK_COMPLEXES, INITIAL_WEATHER, INITIAL_RESERVATIONS, MOCK_ITIL_INCIDENTS } from './data/mockData';
import { simulateCourtTelemetry } from './services/iotGateway';
import {
  aplicarCanchasApi,
  cambiarLuz,
  crearReserva,
  ErrorApi,
  obtenerCanchas,
  obtenerMisReservas,
  pagoSimulado,
  sesionActual,
  aReservaInterfaz,
  iniciarWebpay,
  obtenerConfigPagos,
  obtenerReservasComplejo,
  redirigirAWebpay,
} from './services/apiClient';
import { Navbar } from './components/Navbar';
import { ExploreCourtsView } from './components/views/ExploreCourtsView';
import { ReelsView } from './components/views/ReelsView';
import { PlayerPortal } from './components/roles/PlayerPortal';
import { OwnerDashboard } from './components/roles/OwnerDashboard';
import { AuthModal } from './components/auth/AuthModal';
import { Footer } from './components/common/Footer';
import { AIAssistantWidget } from './components/ai/AIAssistantWidget';

export const App: React.FC = () => {
  // Navegación de vistas para el cliente
  const [activeView, setActiveView] = useState<'home' | 'reels' | 'booking'>('home');

  // Estado de Rol Activo: 'player' (cliente) u 'owner' (dueño de la cancha)
  const [currentRole, setCurrentRole] = useState<UserRole>('player');

  // Estado de Autenticación con Login propio y Normativas
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [currentUser, setCurrentUser] = useState<string | null>(sesionActual()?.nombre ?? null);

  // Estado de conexión con la API de CanCha (backend Node.js + PostgreSQL)
  const [isSupabaseConnected, setIsSupabaseConnected] = useState<boolean>(false);

  // El complejo y la cancha única de Babyfútbol
  const [complexes, setComplexes] = useState<Complex[]>(MOCK_COMPLEXES);
  const activeComplex = complexes[0];
  const courts = activeComplex.courts;
  const babyCourt = courts[0];

  // Estado del Clima de Chillán
  const [weather, setWeather] = useState<WeatherCondition>(INITIAL_WEATHER);

  // Modo Offline Edge (Tolerancia a cortes de internet en Ñuble)
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(false);

  // Reservas de la Cancha de Babyfútbol
  const [reservations, setReservations] = useState<Reservation[]>(INITIAL_RESERVATIONS);

  // Notificación flotante
  const [notification, setNotification] = useState<string | null>(null);

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  // Carga inicial: canchas desde la API
  useEffect(() => {
    let activo = true;

    async function sincronizar() {
      try {
        const canchas = await obtenerCanchas();
        if (!activo) return;
        if (canchas.length > 0) setComplexes(prev => aplicarCanchasApi(prev, canchas));
        setIsSupabaseConnected(true);
        showNotification("🟢 Conectado a la API de CanCha.");
      } catch (err) {
        console.warn("[API] Usando datos locales de respaldo:", err);
      }
    }

    sincronizar();
    return () => { activo = false; };
  }, []);

  // Reservas del usuario con sesión. Se actualizan cada 15 segundos (reemplaza la suscripción en tiempo real).
  useEffect(() => {
    let activo = true;
    async function cargarMisReservas() {
      const sesion = sesionActual();
      if (!sesion) return;
      try {
        const lista = sesion.rol === 'dueno' ? await obtenerReservasComplejo() : await obtenerMisReservas();
        if (activo) setReservations(lista);
      } catch (err) {
        console.warn("[API] No se pudieron cargar las reservas:", err);
      }
    }
    cargarMisReservas();
    const intervalo = setInterval(cargarMisReservas, 15000);
    return () => { activo = false; clearInterval(intervalo); };
  }, [currentUser]);

  // Volver de Webpay: ?pago=ok|rechazado|cancelado
  useEffect(() => {
    const estado = new URLSearchParams(window.location.search).get('pago');
    if (!estado) return;
    const mensajes: Record<string, string> = {
      ok: '✅ Pago aprobado. Tu pase QR ya está disponible en "Mis Pases".',
      rechazado: 'El pago fue rechazado por Webpay. La reserva no se confirmó.',
      cancelado: 'Cancelaste el pago. La reserva quedó pendiente.',
    };
    showNotification(mensajes[estado] ?? 'Estado de pago desconocido.');
    window.history.replaceState({}, '', window.location.pathname);
  }, []);

  // Conmutar relé de luces: se muestra al instante y se envía a la API (requiere sesión de dueño).
  const handleToggleCourtRelay = (courtId: string) => {
    const court = complexes.flatMap(c => c.courts).find(c => c.id === courtId);
    if (!court) return;
    const nextState = !court.iot.relayState;

    setComplexes(prev => prev.map(comp => ({
      ...comp,
      courts: comp.courts.map(c => (c.id === courtId ? simulateCourtTelemetry(c, nextState) : c)),
    })));

    cambiarLuz(courtId, nextState)
      .then(() => showNotification(
        nextState
          ? "[IoT SEC] Luces encendidas por la API. Se apagan solas al cumplir la hora."
          : "[IoT SEC] Luces apagadas por la API."
      ))
      .catch((err: unknown) => showNotification(
        err instanceof ErrorApi && (err.status === 401 || err.status === 403)
          ? "Solo el dueño con sesión iniciada puede controlar las luces en el servidor. Cambió solo en pantalla."
          : "No se pudo contactar a la API. Cambió solo en pantalla."
      ));
  };


  // Actualizar configuración de Yield Management
  const handleUpdateYieldConfig = (newConfig: Complex['yieldConfig']) => {
    setComplexes(prev => prev.map(c => ({ ...c, yieldConfig: newConfig })));
    showNotification('Parámetros de Tarifa Dinámica actualizados correctamente.');
  };

  // Simular cambio climático en Chillán
  const handleToggleWeather = () => {
    setWeather(prev => {
      if (prev.condition === 'nublado') {
        showNotification('Simulación: Lluvia moderada en Chillán (El algoritmo ofrece descuentos promocionales).');
        return {
          city: 'Chillán (Región de Ñuble)',
          temperatureC: 13,
          condition: 'lluvia_fuerte',
          precipitationProbability: 85,
          description: 'Lluvia en Chillán. Tarificación dinámica activa incentivo de descuento para partidos diurnos.',
          updatedAt: new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
        };
      } else if (prev.condition === 'lluvia_fuerte') {
        showNotification('Simulación: Tarde despejada en Chillán (Condiciones estándar).');
        return {
          city: 'Chillán (Región de Ñuble)',
          temperatureC: 22,
          condition: 'soleado',
          precipitationProbability: 0,
          description: 'Cielo despejado en Chillán. Alta demanda para partidos nocturnos.',
          updatedAt: new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
        };
      } else {
        showNotification('Simulación: Tiempo templado en Chillán.');
        return INITIAL_WEATHER;
      }
    });
  };

  // Manejo de Auth
  const handleAuthSuccess = (role: UserRole, name: string) => {
    setCurrentUser(name);
    setCurrentRole(role);
    if (role === 'owner') {
      showNotification(`¡Bienvenido ${name}! Has iniciado sesión en el Panel del Dueño.`);
    } else {
      showNotification(`¡Bienvenido ${name}! Has ingresado como Capitán/Jugador.`);
      setActiveView('booking');
    }
  };

  // Desplazarse al mapa
  const handleScrollToMap = () => {
    if (currentRole !== 'player' || activeView !== 'home') {
      setCurrentRole('player');
      setActiveView('home');
    }
    setTimeout(() => {
      document.getElementById('mapa-ubicacion')?.scrollIntoView({ behavior: 'smooth' });
    }, 150);
  };

  return (
    <div className="min-h-screen bg-[#0b1120] text-slate-100 flex flex-col font-sans selection:bg-[#22c55e] selection:text-slate-950 relative">
      {/* Toast Notification */}
      {notification && (
        <div className="fixed bottom-20 sm:bottom-6 left-6 z-50 bg-[#0f172a] border border-[#22c55e]/60 text-slate-100 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-in slide-in-from-bottom-5 duration-200">
          <div className="w-2.5 h-2.5 rounded-full bg-[#22c55e] animate-ping"></div>
          <span className="text-xs font-semibold">{notification}</span>
        </div>
      )}

      {/* Navbar Superior */}
      <Navbar
        currentRole={currentRole}
        onRoleChange={(role) => {
          setCurrentRole(role);
          if (role === 'player') setActiveView('booking');
        }}
        activeView={activeView}
        onViewChange={setActiveView}
        isOfflineMode={isOfflineMode}
        onToggleOffline={() => {
          setIsOfflineMode(prev => !prev);
          showNotification(!isOfflineMode 
            ? 'Modo Edge Autónomo activado: Simulación de corte de fibra en Chillán. El sistema valida pases con caché local.' 
            : 'Conectividad restablecida. Sincronización en la nube completada.'
          );
        }}
        weather={weather}
        onToggleWeather={handleToggleWeather}
        onOpenAuth={(mode) => {
          setAuthMode(mode);
          setIsAuthModalOpen(true);
        }}
        currentUser={currentUser}
        isSupabaseConnected={isSupabaseConnected}
      />

      {/* Contenido Principal */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* VISTA CLIENTE / JUGADORES */}
        {currentRole === 'player' && (
          <>
            {activeView === 'home' && (
              <ExploreCourtsView
                onSelectCategory={() => setActiveView('booking')}
                onOpenAuth={(mode) => {
                  setAuthMode(mode);
                  setIsAuthModalOpen(true);
                }}
              />
            )}

            {activeView === 'reels' && (
              <ReelsView
                onNavigateToCourts={() => setActiveView('booking')}
              />
            )}

            {activeView === 'booking' && (
              <PlayerPortal
                complex={activeComplex}
                courts={courts}
                weather={weather}
                reservations={reservations}
                onNewReservation={async (borrador) => {
                  // El pase QR lo genera el servidor; el navegador no lo inventa.
                  if (!sesionActual()) {
                    showNotification('Inicia sesión para reservar: el pase QR lo genera el servidor.');
                    return null;
                  }
                  try {
                    const inicio = new Date(`${borrador.date}T${borrador.timeSlot.slice(0, 5)}:00`);
                    const creada = await crearReserva(borrador.courtId, inicio);

                    // Pago: el servidor decide el monto. Con Webpay, el navegador va a Transbank y vuelve con el resultado.
                    const config = await obtenerConfigPagos();
                    if (config.webpay) {
                      const pago = await iniciarWebpay(creada.id);
                      redirigirAWebpay(pago.url, pago.token);
                      return null;
                    }
                    let pagada = false;
                    if (config.simulado) {
                      try {
                        await pagoSimulado(creada.id, borrador.finalPrice);
                        pagada = true;
                      } catch {
                        showNotification('La reserva quedó pendiente de pago.');
                      }
                    } else {
                      showNotification('Reserva pendiente de pago: no hay medio de pago activo en el servidor.');
                    }

                    const confirmada: Reservation = {
                      ...aReservaInterfaz({
                        id: creada.id,
                        idCancha: borrador.courtId,
                        canchaNombre: '',
                        inicio: inicio.toISOString(),
                        pase: creada.pase,
                        pagada,
                        estado: pagada ? 'confirmada' : 'bloqueada',
                        encendidoDesde: creada.encendidoDesde,
                        apagadoEn: creada.apagadoEn,
                      }),
                      playerName: borrador.playerName,
                      playerEmail: borrador.playerEmail,
                      playerPhone: borrador.playerPhone,
                      basePrice: borrador.basePrice,
                      finalPrice: borrador.finalPrice,
                    };
                    setReservations(prev => [confirmada, ...prev]);
                    showNotification(`¡Reserva creada! Pase QR: ${creada.pase.slice(0, 12)}…`);
                    return confirmada;
                  } catch (err) {
                    const mensaje = err instanceof ErrorApi && err.status === 409
                      ? 'Esa hora ya está reservada. Elige otra franja.'
                      : 'No se pudo crear la reserva. Revisa la conexión e inténtalo de nuevo.';
                    showNotification(mensaje);
                    return null;
                  }
                }}
                onSimulateQRScan={(qrCode) => {
                  setCurrentRole('owner');
                  showNotification(`Pase ${qrCode} cargado en el panel del dueño para validar acceso.`);
                }}
              />
            )}
          </>
        )}

        {/* VISTA DEL DUEÑO DE LA CANCHA */}
        {currentRole === 'owner' && (
          <OwnerDashboard
            complex={activeComplex}
            courts={courts}
            weather={weather}
            onToggleCourtRelay={handleToggleCourtRelay}
            onUpdateYieldConfig={handleUpdateYieldConfig}
          />
        )}
      </main>

      {/* WIDGET DEL AGENTE DE IA (CANCHABOT IA FLOTANTE) */}
      <AIAssistantWidget
        court={babyCourt}
        reservations={reservations}
        weather={weather}
        onNavigateToBooking={() => {
          setCurrentRole('player');
          setActiveView('booking');
        }}
        onOpenMap={handleScrollToMap}
      />

      {/* Modal de Autenticación con Login propio y Normativas */}
      <AuthModal
        isOpen={isAuthModalOpen}
        initialMode={authMode}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      {/* FOOTER PERMANENTE EN CADA PÁGINA CON REDES SOCIALES Y CONTACTO */}
      <Footer
        onOpenNormativas={() => {
          setAuthMode('login');
          setIsAuthModalOpen(true);
        }}
        onOpenMap={handleScrollToMap}
        onOpenAI={() => {
          // El botón del widget IA flotante se enfoca o se activa
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        }}
      />
    </div>
  );
};

export default App;
