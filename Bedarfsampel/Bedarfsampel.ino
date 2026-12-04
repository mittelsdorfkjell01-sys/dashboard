/*
  ============================================================
  Bedarfsampel – die Ampel ist grün, bis jemand den Knopf drückt
  ============================================================

  Hardware:
    - Funduino Uno (kompatibel zum Arduino Uno)
    - Ampel-Modul mit drei LEDs:
        Rot  -> Pin 13
        Gelb -> Pin 12
        Grün -> Pin 11
        GND  -> GND am Board
    - Ein Taster (Knopf):
        ein Beinchen -> Pin 2
        anderes Beinchen -> GND
      (Ein zusätzlicher Widerstand ist nicht nötig, weil wir den
       eingebauten "Pull-up"-Widerstand des Arduino benutzen.)

  Ablauf:
    - Normalzustand: Die Ampel zeigt dauerhaft GRÜN.
    - Wird der Knopf gedrückt, läuft einmal diese Folge ab:
        1. Gelb         – 2 Sekunden
        2. Rot          – 5 Sekunden
        3. Rot + Gelb   – 1 Sekunde
        4. Grün         – mindestens 5 Sekunden
      Danach wartet die Ampel wieder auf den nächsten Knopfdruck.
*/


// ------------------------------------------------------------
// Pins: An welchem Pin hängt welches Bauteil?
// ------------------------------------------------------------
const int ROT   = 13;  // Die rote LED ist an Pin 13 angeschlossen
const int GELB  = 12;  // Die gelbe LED ist an Pin 12 angeschlossen
const int GRUEN = 11;  // Die grüne LED ist an Pin 11 angeschlossen
const int KNOPF = 2;   // Der Taster ist an Pin 2 angeschlossen


// ------------------------------------------------------------
// Phasendauern in Millisekunden (1000 ms = 1 Sekunde).
// ------------------------------------------------------------
const int DAUER_GELB       = 2000;  // Gelb leuchtet 2 Sekunden
const int DAUER_ROT        = 5000;  // Rot leuchtet 5 Sekunden
const int DAUER_ROT_GELB   = 1000;  // Rot + Gelb leuchten 1 Sekunde
const int MINDEST_GRUEN    = 5000;  // Danach bleibt die Ampel mindestens
                                    // 5 Sekunden grün, bevor ein neuer
                                    // Knopfdruck zählt. So können die
                                    // Autos auch einmal fahren.


// ------------------------------------------------------------
// setup() wird genau EINMAL beim Start ausgeführt.
// ------------------------------------------------------------
void setup() {
  // Die drei LED-Pins sind Ausgänge (der Arduino schaltet die LEDs).
  pinMode(ROT, OUTPUT);
  pinMode(GELB, OUTPUT);
  pinMode(GRUEN, OUTPUT);

  // Der Knopf-Pin ist ein Eingang (der Arduino "liest" den Knopf).
  // INPUT_PULLUP schaltet einen eingebauten Widerstand ein.
  // Dadurch gilt:
  //   Knopf NICHT gedrückt -> der Pin meldet HIGH
  //   Knopf gedrückt       -> der Pin ist mit GND verbunden und meldet LOW
  pinMode(KNOPF, INPUT_PULLUP);

  // Zu Beginn sind alle LEDs aus ...
  digitalWrite(ROT, LOW);
  digitalWrite(GELB, LOW);
  digitalWrite(GRUEN, LOW);

  // ... und dann schalten wir in den Normalzustand: Grün.
  digitalWrite(GRUEN, HIGH);
}


// ------------------------------------------------------------
// loop() wird immer wieder von vorne ausgeführt.
// ------------------------------------------------------------
void loop() {

  // ---------- Normalzustand: Grün ----------
  // Alle LEDs ausdrücklich setzen, damit nur Grün leuchtet.
  digitalWrite(ROT, LOW);     // rote LED aus
  digitalWrite(GELB, LOW);    // gelbe LED aus
  digitalWrite(GRUEN, HIGH);  // grüne LED an

  // Ist der Knopf gerade gedrückt? (gedrückt = LOW, siehe setup)
  if (digitalRead(KNOPF) == LOW) {

    // ---------- Phase 1: Gelb ----------
    // Achtung, gleich wird es rot.
    digitalWrite(ROT, LOW);     // rote LED aus
    digitalWrite(GELB, HIGH);   // gelbe LED an
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_GELB);          // warten (2 Sekunden)

    // ---------- Phase 2: Rot ----------
    // Die Autos halten an, Fußgänger können gehen.
    digitalWrite(ROT, HIGH);    // rote LED an
    digitalWrite(GELB, LOW);    // gelbe LED aus
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_ROT);           // warten (5 Sekunden)

    // ---------- Phase 3: Rot + Gelb ----------
    // Gleich wird es wieder grün.
    digitalWrite(ROT, HIGH);    // rote LED bleibt an
    digitalWrite(GELB, HIGH);   // gelbe LED an
    digitalWrite(GRUEN, LOW);   // grüne LED aus
    delay(DAUER_ROT_GELB);      // warten (1 Sekunde)

    // ---------- Phase 4: Grün ----------
    // Die Autos dürfen wieder fahren.
    digitalWrite(ROT, LOW);     // rote LED aus
    digitalWrite(GELB, LOW);    // gelbe LED aus
    digitalWrite(GRUEN, HIGH);  // grüne LED an
    delay(MINDEST_GRUEN);       // mindestens 5 Sekunden grün lassen
  }

  // Wenn der Knopf nicht gedrückt ist, passiert nichts:
  // loop() beginnt sofort von vorne, die Ampel bleibt grün
  // und der Knopf wird erneut abgefragt.
}
