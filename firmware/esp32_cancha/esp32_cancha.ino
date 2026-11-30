// CanCha Smart-Complex: firmware del controlador ESP32 (Tabla 3.4, UC09, UC10, CP-04, CP-05).
//
// Flujo al leer un QR (lector serial conectado a Serial2):
//   1. Si hay MQTT, consulta a la nube y espera hasta 2,5 s la respuesta (SLA-2: menos de 3 s).
//   2. Si no hay respuesta o no hay red, valida contra la lista local que llegó por MQTT.
//   3. Si el pase sirve, enciende el relé y apaga solo a la hora indicada (T + 60 min),
//      aunque la red esté caída.
//
// Bibliotecas (Arduino IDE > Gestionar bibliotecas): PubSubClient, ArduinoJson (v7), Preferences (incluida en ESP32).
// Placa: ESP32 Dev Module. Esta versión no ha sido compilada ni probada en hardware; ver CAMBIOS.md.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <time.h>

// ---- Configuración (completar antes de cargar) ----
const char* WIFI_SSID     = "RED_DEL_PREDIO";
const char* WIFI_CLAVE    = "CLAVE_WIFI";
const char* MQTT_HOST     = "broker.ejemplo.cl";
const int   MQTT_PUERTO   = 8883;
const char* MQTT_USUARIO  = "esp32-baby1";
const char* MQTT_CLAVE    = "CLAVE_MQTT";
const char* DISPOSITIVO   = "ESP32-BABY1-SEC01";
const char* CA_CERT_PEM = R"(
-----BEGIN CERTIFICATE-----
PEGAR_AQUI_EL_CERTIFICADO_DE_LA_CA_DEL_BROKER
-----END CERTIFICATE-----
)";

const int PIN_RELE        = 26;    // Relé de 2 canales optoacoplado (activo en HIGH; invertir si tu módulo es activo en LOW)
const bool RELE_ACTIVO    = HIGH;
const int  RX_LECTOR_QR   = 16;    // Lector QR por serial
const int  TX_LECTOR_QR   = 17;
const long MS_ESPERA_NUBE = 2500;
const int  MAX_LISTA      = 64;
const long SEG_ENCENDIDO_ANTES = 120; // Encender T - 2 min (ticket web)

// ---- Estado ----
WiFiClientSecure red;
PubSubClient mqtt(red);
Preferences memoria;

struct Entrada { char codigo[128]; long inicio; long apagado; };
Entrada lista[MAX_LISTA];
int cantidadLista = 0;

bool luzEncendida = false;
long apagarEnSeg = 0;          // hora de apagado en segundos epoch
volatile bool respuestaLlego = false;
bool respuestaPermitida = false;
long respuestaApagadoSeg = 0;

String temaLista, temaOrden, temaConsulta, temaRespuesta, temaEvento;

long ahoraSeg() { return (long)time(nullptr); }

void encender(long apagarEn) {
  digitalWrite(PIN_RELE, RELE_ACTIVO);
  luzEncendida = true;
  apagarEnSeg = apagarEn;
  Serial.printf("[LUZ] Encendida hasta %ld\n", apagarEn);
}

void apagar() {
  digitalWrite(PIN_RELE, !RELE_ACTIVO);
  luzEncendida = false;
  apagarEnSeg = 0;
  Serial.println("[LUZ] Apagada");
}

// Carga la lista local desde JSON: [{"c":codigo,"i":inicioMs,"a":apagadoMs}, ...]
void cargarLista(const char* json, size_t largo, bool guardar) {
  JsonDocument doc;
  if (deserializeJson(doc, json, largo)) { Serial.println("[LISTA] JSON inválido"); return; }
  cantidadLista = 0;
  for (JsonObject o : doc.as<JsonArray>()) {
    if (cantidadLista >= MAX_LISTA) break;
    strlcpy(lista[cantidadLista].codigo, o["c"] | "", sizeof(lista[0].codigo));
    lista[cantidadLista].inicio = (long)((o["i"] | 0LL) / 1000);
    lista[cantidadLista].apagado = (long)((o["a"] | 0LL) / 1000);
    cantidadLista++;
  }
  Serial.printf("[LISTA] %d códigos cargados\n", cantidadLista);
  if (guardar) memoria.putString("lista", json);
}

// Validación local: mismo criterio que server/src/qr.js (ventana T-2 a T+60).
bool validarLocal(const String& codigo, long& apagarEn) {
  long ahora = ahoraSeg();
  for (int i = 0; i < cantidadLista; i++) {
    if (codigo != lista[i].codigo) continue;
    if (ahora < lista[i].inicio - SEG_ENCENDIDO_ANTES) return false;   // aún no inicia
    if (ahora > lista[i].apagado) return false;                        // vencido
    apagarEn = lista[i].apagado;
    return true;
  }
  return false;
}

void alLlegarMensaje(char* tema, byte* carga, unsigned int largo) {
  String t(tema);
  if (t == temaLista) {
    cargarLista((const char*)carga, largo, true);
  } else if (t == temaOrden) {
    JsonDocument doc;
    if (!deserializeJson(doc, carga, largo)) {
      String accion = String((const char*)(doc["accion"] | ""));
      if (accion == "encender") encender((long)((doc["apagarEn"] | 0LL) / 1000));
      else if (accion == "apagar") apagar();
    }
  } else if (t == temaRespuesta) {
    JsonDocument doc;
    if (!deserializeJson(doc, carga, largo)) {
      respuestaPermitida = doc["permitir"] | false;
      respuestaApagadoSeg = (long)((doc["apagarEn"] | 0LL) / 1000);
      respuestaLlego = true;
    }
  }
}

void conectarRed() {
  WiFi.begin(WIFI_SSID, WIFI_CLAVE);
  while (WiFi.status() != WL_CONNECTED) delay(300);
  configTime(-3 * 3600, 0, "pool.ntp.org");   // Chile continental (UTC-3); ajustar si cambia el horario de verano
  red.setCACert(CA_CERT_PEM);
  mqtt.setServer(MQTT_HOST, MQTT_PUERTO);
  mqtt.setBufferSize(4096);
  mqtt.setCallback(alLlegarMensaje);
}

void asegurarMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connect(DISPOSITIVO, MQTT_USUARIO, MQTT_CLAVE)) {
    mqtt.subscribe(temaLista.c_str(), 1);
    mqtt.subscribe(temaOrden.c_str(), 1);
    mqtt.subscribe(temaRespuesta.c_str(), 1);
    Serial.println("[MQTT] Conectado");
  }
}

// Informa a la nube un acceso resuelto con la lista local, para dejar registro.
void informarEvento(bool permitido, const char* motivo) {
  if (!mqtt.connected()) return;
  JsonDocument doc;
  doc["permitido"] = permitido;
  doc["motivo"] = motivo;
  String cuerpo;
  serializeJson(doc, cuerpo);
  mqtt.publish(temaEvento.c_str(), cuerpo.c_str(), false);
}

void procesarQR(const String& codigo) {
  long apagarEn = 0;

  if (mqtt.connected()) {
    respuestaLlego = false;
    JsonDocument doc;
    doc["token"] = codigo;
    String cuerpo;
    serializeJson(doc, cuerpo);
    mqtt.publish(temaConsulta.c_str(), cuerpo.c_str(), false);

    long limite = millis() + MS_ESPERA_NUBE;
    while (!respuestaLlego && millis() < limite) {
      mqtt.loop();
      delay(10);
    }
    if (respuestaLlego) {
      if (respuestaPermitida) {
        encender(respuestaApagadoSeg);
        Serial.println("[ACCESO] Autorizado por la nube");
      } else {
        Serial.println("[ACCESO] Denegado por la nube");
      }
      return;
    }
    Serial.println("[ACCESO] Sin respuesta de la nube, usando lista local");
  }

  if (validarLocal(codigo, apagarEn)) {
    encender(apagarEn);
    Serial.println("[ACCESO] Autorizado con lista local");
    informarEvento(true, "lista_local");
  } else {
    Serial.println("[ACCESO] Denegado por lista local");
    informarEvento(false, "lista_local_denegado");
  }
}

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, RX_LECTOR_QR, TX_LECTOR_QR);
  pinMode(PIN_RELE, OUTPUT);
  digitalWrite(PIN_RELE, !RELE_ACTIVO);

  temaLista     = String("cancha/") + DISPOSITIVO + "/lista";
  temaOrden     = String("cancha/") + DISPOSITIVO + "/luz/orden";
  temaConsulta  = String("cancha/") + DISPOSITIVO + "/acceso/consulta";
  temaRespuesta = String("cancha/") + DISPOSITIVO + "/acceso/respuesta";
  temaEvento    = String("cancha/") + DISPOSITIVO + "/acceso/evento";

  memoria.begin("cancha", false);
  String guardada = memoria.getString("lista", "");
  if (guardada.length()) cargarLista(guardada.c_str(), guardada.length(), false);

  conectarRed();
}

String bufferQR;

void loop() {
  asegurarMqtt();
  mqtt.loop();

  // Apagado automático: se ejecuta aunque no haya red.
  if (luzEncendida && apagarEnSeg > 0 && ahoraSeg() >= apagarEnSeg) apagar();

  while (Serial2.available()) {
    char c = Serial2.read();
    if (c == '\n' || c == '\r') {
      bufferQR.trim();
      if (bufferQR.length()) procesarQR(bufferQR);
      bufferQR = "";
    } else if (bufferQR.length() < 200) {
      bufferQR += c;
    }
  }
}
