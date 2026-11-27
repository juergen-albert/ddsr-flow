-- DDL (sqlite) of shop; made by @ddsr-flow/engine-relational

CREATE TABLE kunde (
  kundennummer TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  CONSTRAINT pk_kunde PRIMARY KEY (kundennummer)
);

CREATE TABLE lieferant (
  lieferanten_id INTEGER NOT NULL,
  firma TEXT NOT NULL,
  kontakt_telefon TEXT,
  kontakt_email TEXT,
  CONSTRAINT pk_lieferant PRIMARY KEY (lieferanten_id)
);

CREATE TABLE besteller (
  personalnummer INTEGER NOT NULL,
  vorname TEXT,
  nachname TEXT NOT NULL,
  CONSTRAINT pk_besteller PRIMARY KEY (personalnummer)
);

CREATE TABLE adresse (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kunde_kundennummer TEXT,
  strasse TEXT NOT NULL,
  plz TEXT NOT NULL,
  ort TEXT NOT NULL,
  land TEXT,
  CONSTRAINT fk_adresse_kunde_kundennummer FOREIGN KEY (kunde_kundennummer) REFERENCES kunde (kundennummer) ON DELETE CASCADE
);

CREATE TABLE kunde_bevorzugte_lieferanten (
  kunde_kundennummer TEXT NOT NULL,
  lieferant_lieferanten_id INTEGER NOT NULL,
  CONSTRAINT pk_kunde_bevorzugte_lieferanten PRIMARY KEY (kunde_kundennummer, lieferant_lieferanten_id),
  CONSTRAINT fk_kunde_bevorzugte_lieferanten_kunde_kundennummer FOREIGN KEY (kunde_kundennummer) REFERENCES kunde (kundennummer) ON DELETE CASCADE,
  CONSTRAINT fk_kunde_bevorzugte_lieferanten_lieferant_lieferanten_id FOREIGN KEY (lieferant_lieferanten_id) REFERENCES lieferant (lieferanten_id) ON DELETE CASCADE
);

CREATE TABLE bestellung (
  nummer INTEGER NOT NULL,
  datum TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER,
  kunde_kundennummer TEXT NOT NULL,
  lieferant_lieferanten_id INTEGER,
  besteller_personalnummer INTEGER,
  lieferadresse_id INTEGER,
  CONSTRAINT pk_bestellung PRIMARY KEY (nummer),
  CONSTRAINT fk_bestellung_kunde_kundennummer FOREIGN KEY (kunde_kundennummer) REFERENCES kunde (kundennummer),
  CONSTRAINT fk_bestellung_lieferant_lieferanten_id FOREIGN KEY (lieferant_lieferanten_id) REFERENCES lieferant (lieferanten_id),
  CONSTRAINT fk_bestellung_besteller_personalnummer FOREIGN KEY (besteller_personalnummer) REFERENCES besteller (personalnummer),
  CONSTRAINT fk_bestellung_lieferadresse_id FOREIGN KEY (lieferadresse_id) REFERENCES adresse (id)
);

CREATE TABLE bestellposition (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artikel TEXT NOT NULL,
  menge INTEGER NOT NULL,
  einzelpreis REAL,
  bestellung_nummer INTEGER,
  CONSTRAINT fk_bestellposition_bestellung_nummer FOREIGN KEY (bestellung_nummer) REFERENCES bestellung (nummer) ON DELETE CASCADE
);
