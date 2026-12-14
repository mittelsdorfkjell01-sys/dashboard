/*
  Abstandsampel mit HC-SR04 und drei blinkenden LEDs
  --------------------------------------------------
  Der Ultraschallsensor misst laufend den Abstand zu einem Gegenstand.
  Je nach Abstand blinkt genau eine LED – je näher, desto schneller:

    Abstand >= 10 cm          -> grüne LED blinkt langsam
    5 cm <= Abstand < 10 cm   -> weiße LED blinkt schneller
    Abstand < 5 cm            -> rote LED blinkt am schnellsten
    keine gültige Messung     -> grüne LED leuchtet dauerhaft

  Zusätzlich wird der Abstand im Seriellen Monitor (9600 Baud) angezeigt.
  Board: Arduino Uno
*/

// =====================================================================
// EINSTELLUNGEN – hier kannst du alles bequem ändern
// =====================================================================

// --- Pins des Ultraschallsensors ---
const uint8_t PIN_TRIG = 9;    // Trig-Pin: Arduino sendet hier den Startimpuls
const uint8_t PIN_ECHO = 10;   // Echo-Pin: Sensor meldet hier die Laufzeit zurück

// --- Pins der LEDs ---
const uint8_t PIN_LED_GRUEN = 5;
const uint8_t PIN_LED_WEISS = 6;
const uint8_t PIN_LED_ROT   = 7;

// --- Grenzwerte in Zentimetern ---
const float GRENZE_NAH  = 5.0;   // unter diesem Wert: rot
const float GRENZE_FERN = 10.0;  // ab diesem Wert: grün (dazwischen: weiß)

// --- Blinkgeschwindigkeit (Zeit in ms, bis die LED umschaltet) ---
// Kleinere Zahl = schnelleres Blinken
const unsigned long BLINK_GRUEN_MS = 500;   // langsam
const unsigned long BLINK_WEISS_MS = 200;   // schneller
const unsigned long BLINK_ROT_MS   = 70;    // am schnellsten

// --- Weitere Einstellungen ---
const unsigned long MESS_INTERVALL_MS = 100;    // alle 100 ms eine Messung
const unsigned long ECHO_TIMEOUT_US   = 30000;  // max. Wartezeit auf das Echo
                                                // (30 ms entspricht ca. 5 m)
const float MAX_DISTANZ_CM = 400.0;  // mehr kann der HC-SR04 nicht zuverlässig messen
const long  SERIELL_BAUD   = 9600;   // Geschwindigkeit des Seriellen Monitors

// =====================================================================
// Ab hier beginnt das eigentliche Programm
// =====================================================================

// Merkt sich, wann zuletzt gemessen wurde (für das 100-ms-Intervall)
unsigned long letzteMessung = 0;

// Merker für das Blinken
uint8_t       aktiveLed       = 0;     // Pin der LED, die gerade blinkt (0 = keine)
unsigned long blinkIntervall  = 0;     // wie schnell sie gerade blinkt
unsigned long letzterWechsel  = 0;     // wann sie zuletzt umgeschaltet hat
bool          ledIstAn        = false; // ist die blinkende LED gerade an?


// setup() läuft genau einmal nach dem Einschalten bzw. nach einem Reset
void setup() {
  Serial.begin(SERIELL_BAUD);   // Seriellen Monitor starten

  // Sensor-Pins einstellen
  pinMode(PIN_TRIG, OUTPUT);    // Trig: wir senden ein Signal
  pinMode(PIN_ECHO, INPUT);     // Echo: wir empfangen ein Signal
  digitalWrite(PIN_TRIG, LOW);  // Trig sicherheitshalber auf LOW setzen

  // LED-Pins als Ausgänge einstellen
  pinMode(PIN_LED_GRUEN, OUTPUT);
  pinMode(PIN_LED_WEISS, OUTPUT);
  pinMode(PIN_LED_ROT,   OUTPUT);

  alleLedsAus();                // zum Start ist alles aus

  Serial.println(F("Abstandsampel gestartet."));
}


// loop() wird immer wieder von vorne ausgeführt – endlos
void loop() {
  // --- Teil 1: Messen (alle 100 ms) ---
  // millis() liefert die Zeit seit dem Start in Millisekunden.
  if (millis() - letzteMessung >= MESS_INTERVALL_MS) {
    letzteMessung = millis();

    float distanz = messeDistanzCm();   // Abstand messen

    if (distanz < 0) {
      // Negative Zahl bedeutet bei uns: Messung ungültig
      // -> grüne LED leuchtet dauerhaft (Intervall 0 = nicht blinken)
      waehleBlinkLed(PIN_LED_GRUEN, 0);
      Serial.println(F("Distanz: ungueltig (kein Echo)"));
    } else {
      waehleLedNachAbstand(distanz);
      Serial.print(F("Distanz: "));
      Serial.print(distanz, 1);         // mit einer Nachkommastelle
      Serial.println(F(" cm"));
    }
  }

  // --- Teil 2: Blinken (läuft ständig, unabhängig von der Messung) ---
  blinken();
}


// ---------------------------------------------------------------------
// Misst den Abstand und gibt ihn in cm zurück.
// Gibt -1 zurück, wenn die Messung ungültig war.
// ---------------------------------------------------------------------
float messeDistanzCm() {
  // 1) Einen 10 Mikrosekunden langen Impuls an Trig senden.
  //    Das ist für den Sensor das Startsignal.
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  // 2) Der Sensor setzt Echo auf HIGH, solange der Schall unterwegs ist.
  //    pulseIn() misst, wie lange Echo HIGH ist (in Mikrosekunden).
  //    Dank Timeout wartet pulseIn() höchstens ECHO_TIMEOUT_US und
  //    liefert 0, wenn kein Echo kommt – so bleibt das Programm nie hängen.
  unsigned long dauer = pulseIn(PIN_ECHO, HIGH, ECHO_TIMEOUT_US);

  if (dauer == 0) {
    return -1;   // kein Echo -> ungültig
  }

  // 3) Zeit in Abstand umrechnen:
  //    Schall ist ca. 343 m/s schnell = 0,0343 cm pro Mikrosekunde.
  //    Der Schall läuft hin UND zurück, deshalb teilen wir durch 2.
  float distanz = dauer * 0.0343 / 2.0;

  if (distanz > MAX_DISTANZ_CM) {
    return -1;   // unrealistisch großer Wert -> ungültig
  }

  return distanz;
}


// ---------------------------------------------------------------------
// Entscheidet anhand des Abstands, welche LED wie schnell blinkt.
// ---------------------------------------------------------------------
void waehleLedNachAbstand(float distanz) {
  if (distanz >= GRENZE_FERN) {
    waehleBlinkLed(PIN_LED_GRUEN, BLINK_GRUEN_MS);   // 10 cm oder mehr
  } else if (distanz >= GRENZE_NAH) {
    waehleBlinkLed(PIN_LED_WEISS, BLINK_WEISS_MS);   // 5 cm bis unter 10 cm
  } else {
    waehleBlinkLed(PIN_LED_ROT, BLINK_ROT_MS);       // unter 5 cm
  }
}


// ---------------------------------------------------------------------
// Legt fest, welche LED blinken soll (pin = 0 bedeutet: keine).
// intervall = 0 bedeutet: LED leuchtet dauerhaft, ohne zu blinken.
// Nur wenn sich LED oder Blinkzeit ändern, wird neu gestartet – sonst
// würde das Blinken bei jeder Messung unterbrochen.
// ---------------------------------------------------------------------
void waehleBlinkLed(uint8_t pin, unsigned long intervall) {
  if (pin == aktiveLed && intervall == blinkIntervall) {
    return;   // alles wie vorher -> einfach weitermachen
  }

  alleLedsAus();             // alte LED aus, damit nie zwei gleichzeitig leuchten
  aktiveLed      = pin;
  blinkIntervall = intervall;

  if (aktiveLed != 0) {
    digitalWrite(aktiveLed, HIGH);   // neue LED sofort einschalten
    ledIstAn       = true;
    letzterWechsel = millis();
  }
}


// ---------------------------------------------------------------------
// Schaltet die aktive LED um (an <-> aus), sobald ihre Blinkzeit um ist.
// ---------------------------------------------------------------------
void blinken() {
  if (aktiveLed == 0 || blinkIntervall == 0) {
    return;   // keine LED aktiv oder LED soll dauerhaft leuchten
  }

  if (millis() - letzterWechsel >= blinkIntervall) {
    letzterWechsel = millis();
    ledIstAn = !ledIstAn;                          // Zustand umdrehen
    digitalWrite(aktiveLed, ledIstAn ? HIGH : LOW);
  }
}


// ---------------------------------------------------------------------
// Schaltet alle drei LEDs aus.
// ---------------------------------------------------------------------
void alleLedsAus() {
  digitalWrite(PIN_LED_GRUEN, LOW);
  digitalWrite(PIN_LED_WEISS, LOW);
  digitalWrite(PIN_LED_ROT,   LOW);
  ledIstAn = false;
}
