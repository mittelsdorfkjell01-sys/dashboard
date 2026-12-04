/*
  ============================================================
  Bewegungsampel – die Ampel ist grün, bis der Bewegungsmelder
  jemanden erkennt
  ============================================================

  Hardware:
    - Funduino Uno (kompatibel zum Arduino Uno)
    - Ampel-Modul mit drei LEDs:
        Rot  -> Pin 13
        Gelb -> Pin 12
        Grün -> Pin 11
        GND  -> GND am Board
    - Bewegungsmelder (PIR-Sensor, z. B. HC-SR501) mit 3 Anschlüssen:
        VCC (+)   -> 5V am Board
        OUT       -> Pin 2
        GND (-)   -> GND am Board

  So funktioniert der Bewegungsmelder:
    - Keine Bewegung -> der OUT-Pin meldet LOW
    - Bewegung       -> der OUT-Pin meldet HIGH (für ein paar Sekunden)

  Ablauf:
    - Nach dem Einschalten braucht der Sensor ca. 30 Sekunden,
      um sich einzustellen. In dieser Zeit blinkt Gelb.
    - Normalzustand: Die Ampel zeigt dauerhaft GRÜN.
    - Erkennt der Sensor eine Bewegung, läuft einmal diese Folge ab:
        1. Gelb         – 2 Sekunden
        2. Rot          – 5 Sekunden
        3. Rot + Gelb   – 1 Sekunde
        4. Grün         – mindestens 5 Sekunden
      Danach wartet die Ampel wieder auf die nächste Bewegung.
*/


// ------------------------------------------------------------
// Pins: An welchem Pin hängt welches Bauteil?
// ------------------------------------------------------------
const int ROT    = 13;  // Die rote LED ist an Pin 13 angeschlossen
const int GELB   = 12;  // Die gelbe LED ist an Pin 12 angeschlossen
const int GRUEN  = 11;  // Die grüne LED ist an Pin 11 angeschlossen
const int SENSOR = 2;   // Der OUT-Pin des Bewegungsmelders ist an Pin 2


// ------------------------------------------------------------
// Phasendauern in Millisekunden (1000 ms = 1 Sekunde).
// ------------------------------------------------------------
const int DAUER_GELB     = 2000;  // Gelb leuchtet 2 Sekunden
const int DAUER_ROT      = 5000;  // Rot leuchtet 5 Sekunden
const int DAUER_ROT_GELB = 1000;  // Rot + Gelb leuchten 1 Sekunde
const int MINDEST_GRUEN  = 5000;  // Danach mindestens 5 Sekunden Grün,
                                  // bevor eine neue Bewegung zählt.
const int AUFWAERMZEIT   = 30;    // So viele Sekunden braucht der Sensor
                                  // nach dem Einschalten zum Einstellen.


// ------------------------------------------------------------
// setup() wird genau EINMAL beim Start ausgeführt.
// ------------------------------------------------------------
void setup() {
  // Die drei LED-Pins sind Ausgänge (der Arduino schaltet die LEDs).
  pinMode(ROT, OUTPUT);
  pinMode(GELB, OUTPUT);
  pinMode(GRUEN, OUTPUT);

  // Der Sensor-Pin ist ein Eingang (der Arduino "liest" den Sensor).
  // Hier reicht INPUT, denn der Sensor liefert selbst HIGH oder LOW.
  pinMode(SENSOR, INPUT);

  // Zu Beginn sind alle LEDs aus.
  digitalWrite(ROT, LOW);
  digitalWrite(GELB, LOW);
  digitalWrite(GRUEN, LOW);

  // Aufwärmzeit: Der Sensor braucht nach dem Einschalten etwas Zeit
  // und meldet in dieser Zeit oft "falsche" Bewegungen.
  // Damit man sieht, dass die Ampel noch nicht bereit ist,
  // blinkt Gelb einmal pro Sekunde.
  for (int sekunde = 0; sekunde < AUFWAERMZEIT; sekunde = sekunde + 1) {
    digitalWrite(GELB, HIGH);  // gelbe LED an
    delay(500);                // eine halbe Sekunde warten
    digitalWrite(GELB, LOW);   // gelbe LED aus
    delay(500);                // eine halbe Sekunde warten
  }
}


// ------------------------------------------------------------
// loop() wird immer wieder von vorne ausgeführt.
// ------------------------------------------------------------
void loop() {

  // ---------- Normalzustand: Grün ----------
  digitalWrite(ROT, LOW);     // rote LED aus
  digitalWrite(GELB, LOW);    // gelbe LED aus
  digitalWrite(GRUEN, HIGH);  // grüne LED an

  // Hat der Sensor eine Bewegung erkannt? (Bewegung = HIGH)
  if (digitalRead(SENSOR) == HIGH) {

    // ---------- Phase 1: Gelb ----------
    digitalWrite(ROT, LOW);     // rote LED aus
    digitalWrite(GELB, HIGH);   // gelbe LED an
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_GELB);          // warten (2 Sekunden)

    // ---------- Phase 2: Rot ----------
    digitalWrite(ROT, HIGH);    // rote LED an
    digitalWrite(GELB, LOW);    // gelbe LED aus
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_ROT);           // warten (5 Sekunden)

    // ---------- Phase 3: Rot + Gelb ----------
    digitalWrite(ROT, HIGH);    // rote LED bleibt an
    digitalWrite(GELB, HIGH);   // gelbe LED an
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_ROT_GELB);      // warten (1 Sekunde)

    // ---------- Phase 4: Grün ----------
    digitalWrite(ROT, LOW);     // rote LED aus
    digitalWrite(GELB, LOW);    // gelbe LED aus
    digitalWrite(GRUEN, HIGH);  // grüne LED an
    delay(MINDEST_GRUEN);       // mindestens 5 Sekunden grün lassen
  }

  // Keine Bewegung: loop() beginnt sofort von vorne,
  // die Ampel bleibt grün und der Sensor wird erneut abgefragt.
}
