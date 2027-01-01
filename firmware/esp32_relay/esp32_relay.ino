// ESP32 + 1-channel relay. Accepts "OPEN <seconds>" on USB serial, or POST /open?seconds=4 with header X-Token.
#include <WiFi.h>
#include <WebServer.h>

const char* WIFI_SSID = "";          // leave empty for USB-only use
const char* WIFI_PASS = "";
const char* TOKEN     = "";          // set a long random string to enable HTTP
const int   RELAY_PIN = 26;
const bool  ACTIVE_LOW = true;       // many relay modules switch on with LOW; flip if yours is reversed

WebServer server(80);
unsigned long offAt = 0;
bool isOn = false;

void relay(bool on) { digitalWrite(RELAY_PIN, on != ACTIVE_LOW ? HIGH : LOW); isOn = on; }
void openFor(int s) { s = constrain(s, 1, 10); relay(true); offAt = millis() + s * 1000UL; }

void handleOpen() {
  if (strlen(TOKEN) < 16 || server.header("X-Token") != TOKEN) { server.send(401, "text/plain", "no"); return; }
  openFor(server.hasArg("seconds") ? server.arg("seconds").toInt() : 4);
  server.send(200, "text/plain", "OK");
}

void setup() {
  digitalWrite(RELAY_PIN, ACTIVE_LOW ? HIGH : LOW);   // stay OFF during boot
  pinMode(RELAY_PIN, OUTPUT);
  relay(false);
  Serial.begin(115200);
  Serial.setTimeout(200);
  if (strlen(WIFI_SSID)) {
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    const char* keys[] = {"X-Token"};
    server.collectHeaders(keys, 1);
    server.on("/open", HTTP_POST, handleOpen);
    server.begin();
  }
}

void loop() {
  if (isOn && (long)(millis() - offAt) >= 0) relay(false);
  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    if (line.startsWith("OPEN")) { openFor(line.length() > 5 ? line.substring(5).toInt() : 4); Serial.println("OK"); }
  }
  if (strlen(WIFI_SSID)) server.handleClient();
}
