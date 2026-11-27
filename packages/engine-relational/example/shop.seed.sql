-- Test data of the example shop (docs/shop-service.md). The database service runs this script once,
-- when it makes a new database file shop.sqlite (after the tables of shop.sqlite.sql).

INSERT INTO kunde (kundennummer, name, email) VALUES
  ('K-1', 'Erika Muster', 'erika@example.org'),
  ('K-2', 'Max Mustermann', NULL),
  ('K-3', 'Lena Beispiel', 'lena@example.org');

INSERT INTO adresse (id, kunde_kundennummer, strasse, plz, ort, land) VALUES
  (1, 'K-1', 'Hauptstr. 1', '07743', 'Jena', 'DE'),
  (2, 'K-1', 'Nebenweg 2', '99423', 'Weimar', 'DE'),
  (3, 'K-2', 'Ringstr. 5', '04109', 'Leipzig', 'DE'),
  (4, 'K-3', 'Am Markt 3', '01067', 'Dresden', 'DE');

INSERT INTO lieferant (lieferanten_id, firma, kontakt_telefon, kontakt_email) VALUES
  (7, 'ACME Schrauben', '+49 3641 0', 'bestellung@acme.example'),
  (8, 'Mutternwerk', NULL, 'info@mutternwerk.example');

INSERT INTO kunde_bevorzugte_lieferanten (kunde_kundennummer, lieferant_lieferanten_id) VALUES ('K-1', 7);

INSERT INTO besteller (personalnummer, vorname, nachname) VALUES
  (42, 'Paul', 'Muster'),
  (43, 'Sara', 'Huber');

INSERT INTO bestellung (nummer, datum, status, version, kunde_kundennummer, lieferant_lieferanten_id, besteller_personalnummer, lieferadresse_id) VALUES
  (1000, '2026-11-20T09:00:00.000Z', 'BESTAETIGT', 1, 'K-1', 7, 42, 2),
  (1001, '2026-11-10T14:30:00.000Z', 'GELIEFERT', 1, 'K-2', 7, 43, 3);

INSERT INTO bestellposition (artikel, menge, einzelpreis, bestellung_nummer) VALUES
  ('Schraube M6', 100, 0.12, 1000),
  ('Mutter M6', 100, 0.05, 1000),
  ('Unterlegscheibe', 50, 0.02, 1001);
