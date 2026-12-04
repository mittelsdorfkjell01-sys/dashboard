/*
  ============================================================
  Autoampel – einfache deutsche Ampelschaltung
  ============================================================

  Hardware:
    - Funduino Uno (kompatibel zum Arduino Uno)
    - Ampel-Modul mit drei LEDs:
        Rot  -> Pin 13
        Gelb -> Pin 12
        Grün -> Pin 11
        GND  -> GND am Board

  Ablauf (wiederholt sich endlos):
    1. Rot          – 5 Sekunden
    2. Rot + Gelb   – 1 Sekunde
    3. Grün         – 5 Sekunden
    4. Gelb         – 2 Sekunden
    ... danach wieder von vorne mit Rot.
*/


// ------------------------------------------------------------
// Pins: An welchem Pin hängt welche LED?
// "const" bedeutet: Der Wert ist eine Konstante und ändert sich
// während das Programm läuft nicht mehr.
// ------------------------------------------------------------
const int ROT  = 13;   // Die rote LED ist an Pin 13 angeschlossen
const int GELB = 12;   // Die gelbe LED ist an Pin 12 angeschlossen
const int GRUEN = 11;  // Die grüne LED ist an Pin 11 angeschlossen
                       // (In Namen nutzen wir "UE" statt "Ü",
                       //  weil Umlaute im Code nicht erlaubt sind.)


// ------------------------------------------------------------
// Phasendauern in Millisekunden (1000 ms = 1 Sekunde).
// Hier kannst du die Zeiten der Ampel ganz einfach ändern.
// ------------------------------------------------------------
const int DAUER_ROT      = 5000;  // Rot leuchtet 5 Sekunden
const int DAUER_ROT_GELB = 1000;  // Rot + Gelb leuchten 1 Sekunde
const int DAUER_GRUEN    = 5000;  // Grün leuchtet 5 Sekunden
const int DAUER_GELB     = 2000;  // Gelb leuchtet 2 Sekunden


// ------------------------------------------------------------
// setup() wird genau EINMAL ausgeführt, wenn der Arduino startet
// (oder nach dem Drücken der Reset-Taste).
// ------------------------------------------------------------
void setup() {
  // Alle drei LED-Pins als Ausgang festlegen.
  // OUTPUT heißt: Der Arduino gibt an diesem Pin Strom aus
  // und kann so die LED ein- und ausschalten.
  pinMode(ROT, OUTPUT);    // Pin der roten LED ist ein Ausgang
  pinMode(GELB, OUTPUT);   // Pin der gelben LED ist ein Ausgang
  pinMode(GRUEN, OUTPUT);  // Pin der grünen LED ist ein Ausgang

  // Zu Beginn sollen alle LEDs aus sein.
  // LOW bedeutet: kein Strom -> LED ist aus.
  digitalWrite(ROT, LOW);    // rote LED aus
  digitalWrite(GELB, LOW);   // gelbe LED aus
  digitalWrite(GRUEN, LOW);  // grüne LED aus
}


// ------------------------------------------------------------
// loop() wird nach setup() immer wieder von vorne ausgeführt –
// so lange, bis der Arduino keinen Strom mehr hat.
// In jeder Phase schalten wir ALLE drei LEDs ausdrücklich
// an (HIGH) oder aus (LOW). So kann nie eine falsche LED leuchten.
// ------------------------------------------------------------
void loop() {

  // ---------- Phase 1: Rot ----------
  // Die Autos müssen anhalten.
  digitalWrite(ROT, HIGH);    // rote LED an
  digitalWrite(GELB, LOW);    // gelbe LED aus
  digitalWrite(GRUEN, LOW);   // grüne LED aus
  delay(DAUER_ROT);           // warten (5 Sekunden)

  // ---------- Phase 2: Rot + Gelb ----------
  // Achtung, gleich wird es grün – bereit machen zum Losfahren.
  digitalWrite(ROT, HIGH);    // rote LED bleibt an
  digitalWrite(GELB, HIGH);   // gelbe LED an
  digitalWrite(GRUEN, LOW);   // grüne LED aus
  delay(DAUER_ROT_GELB);      // warten (1 Sekunde)

  // ---------- Phase 3: Grün ----------
  // Die Autos dürfen fahren.
  digitalWrite(ROT, LOW);     // rote LED aus
  digitalWrite(GELB, LOW);    // gelbe LED aus
  digitalWrite(GRUEN, HIGH);  // grüne LED an
  delay(DAUER_GRUEN);         // warten (5 Sekunden)

  // ---------- Phase 4: Gelb ----------
  // Achtung, gleich wird es rot – die Autos sollen anhalten.
  digitalWrite(ROT, LOW);     // rote LED aus
  digitalWrite(GELB, HIGH);   // gelbe LED an
  digitalWrite(GRUEN, LOW);   // grüne LED aus
  delay(DAUER_GELB);          // warten (2 Sekunden)

  // Hier ist loop() zu Ende und beginnt automatisch
  // wieder oben bei Phase 1 (Rot).
}
