/*
  ============================================================
  Kartenampel – die Ampel ist grün, bis jemand eine Karte
  (oder den Schlüsselanhänger) an den RFID-Leser hält
  ============================================================

  Hardware:
    - Funduino Uno (kompatibel zum Arduino Uno)
    - RFID-Leser RC522 mit Karte / Schlüsselanhänger
    - Ampel-Modul mit drei LEDs

  WICHTIG: Der RFID-Leser braucht die Pins 11, 12 und 13.
  Deshalb hängt die Ampel jetzt an anderen Pins (7, 6, 5)!

  Anschlüsse Ampel-Modul:
    Rot  -> Pin 7
    Gelb -> Pin 6
    Grün -> Pin 5
    GND  -> GND

  Anschlüsse RFID-Leser RC522:
    SDA  -> Pin 10
    SCK  -> Pin 13
    MOSI -> Pin 11
    MISO -> Pin 12
    IRQ  -> (bleibt frei)
    GND  -> GND
    RST  -> Pin 9
    3.3V -> 3.3V   (NICHT an 5V anschließen!)

  Benötigte Bibliothek:
    "MFRC522" (von GithubCommunity) – in der Arduino IDE über
    Werkzeuge -> Bibliotheken verwalten installieren.

  Ablauf:
    - Normalzustand: Die Ampel zeigt dauerhaft GRÜN.
    - Wird eine Karte an den Leser gehalten, läuft einmal ab:
        1. Gelb         – 2 Sekunden
        2. Rot          – 5 Sekunden
        3. Rot + Gelb   – 1 Sekunde
        4. Grün         – mindestens 5 Sekunden
      Danach wartet die Ampel wieder auf die nächste Karte.
*/


// ------------------------------------------------------------
// Bibliotheken einbinden.
// SPI.h ist schon in der Arduino IDE enthalten. Darüber "spricht"
// der Arduino mit dem RFID-Leser.
// MFRC522.h enthält fertige Befehle für den RFID-Leser.
// ------------------------------------------------------------
#include <SPI.h>
#include <MFRC522.h>


// ------------------------------------------------------------
// Pins der Ampel
// ------------------------------------------------------------
const int ROT   = 7;   // Die rote LED ist an Pin 7 angeschlossen
const int GELB  = 6;   // Die gelbe LED ist an Pin 6 angeschlossen
const int GRUEN = 5;   // Die grüne LED ist an Pin 5 angeschlossen


// ------------------------------------------------------------
// Pins des RFID-Lesers
// (SCK, MOSI und MISO müssen beim Uno immer an 13, 11 und 12 –
//  die stellt die SPI-Bibliothek automatisch ein.)
// ------------------------------------------------------------
const int RFID_SDA = 10;  // SDA-Pin des Lesers an Pin 10
const int RFID_RST = 9;   // RST-Pin des Lesers an Pin 9


// ------------------------------------------------------------
// Phasendauern in Millisekunden (1000 ms = 1 Sekunde).
// ------------------------------------------------------------
const int DAUER_GELB     = 2000;  // Gelb leuchtet 2 Sekunden
const int DAUER_ROT      = 5000;  // Rot leuchtet 5 Sekunden
const int DAUER_ROT_GELB = 1000;  // Rot + Gelb leuchten 1 Sekunde
const int MINDEST_GRUEN  = 5000;  // Danach mindestens 5 Sekunden Grün


// ------------------------------------------------------------
// Den RFID-Leser als "Objekt" anlegen. Über den Namen "leser"
// können wir ihn im Programm benutzen.
// ------------------------------------------------------------
MFRC522 leser(RFID_SDA, RFID_RST);


// ------------------------------------------------------------
// setup() wird genau EINMAL beim Start ausgeführt.
// ------------------------------------------------------------
void setup() {
  // Die drei LED-Pins sind Ausgänge.
  pinMode(ROT, OUTPUT);
  pinMode(GELB, OUTPUT);
  pinMode(GRUEN, OUTPUT);

  // Zu Beginn alle LEDs aus.
  digitalWrite(ROT, LOW);
  digitalWrite(GELB, LOW);
  digitalWrite(GRUEN, LOW);

  // Verbindung zum RFID-Leser starten.
  SPI.begin();          // SPI-Verbindung starten
  leser.PCD_Init();     // RFID-Leser einschalten und vorbereiten
}


// ------------------------------------------------------------
// loop() wird immer wieder von vorne ausgeführt.
// ------------------------------------------------------------
void loop() {

  // ---------- Normalzustand: Grün ----------
  digitalWrite(ROT, LOW);     // rote LED aus
  digitalWrite(GELB, LOW);    // gelbe LED aus
  digitalWrite(GRUEN, HIGH);  // grüne LED an

  // Liegt eine NEUE Karte am Leser UND konnte sie gelesen werden?
  if (leser.PICC_IsNewCardPresent() && leser.PICC_ReadCardSerial()) {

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

    // Karte "schlafen legen". Bleibt sie liegen, startet die
    // Ampel nicht sofort neu – erst wenn sie neu angehalten wird.
    leser.PICC_HaltA();
  }

  // Keine Karte: loop() beginnt sofort von vorne,
  // die Ampel bleibt grün und der Leser wird erneut abgefragt.
}
