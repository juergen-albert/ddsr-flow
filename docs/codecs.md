# Serialisierer und Cast (2026-11-17)

Umsetzung von `models-and-instances.md` Abschnitt 7, Punkt 5: strenge Typen, **keine impliziten
Casts**. Ein Objekt geht nur über einen sichtbaren Serialisierer nach Node-RED, zurück nur über
einen sichtbaren Cast mit Zieltyp. Metamodell: `metamodel.md`, Code: `engine/src/codecs.ts`.

**Serialisieren** (`flow:SerializeTask`, `format` JSON | XMI) – Ausgang `string`:
- JSON: EObject als EMF JSON (`JSONSave` von `@emfts/core`, `"eClass": "nsURI#//Name"`); ein
  einfaches JSON-Objekt (DDSR-Ergebnis, Instanzdaten) so wie es ist; primitiver Wert als JSON-Text.
- XMI (`XMIResource` von `@emfts/core`): EObject, oder JSON-Objekt mit bekannter Klasse (`eClass`).
  Sonst Fehler Art `serialize`. Primitiver Wert in XMI → Prüfung lehnt ab.

**Cast** (`flow:CastTask`, Zieltyp `type` oder `classifier`, `format` JSON | XMI | AUTO) – Eingang
untypisiert (Node-RED) oder `string`, Ausgang = Zieltyp:
- boolean: `true`/`false` oder `"true"`/`"false"`; int/long: ganze Zahl oder Text wie `"42"`
  (int im Bereich ±2³¹); double: endliche Zahl oder Zahltext; string: Text, Zahl, boolean.
  Alles andere (`"ja"`, `1` für boolean, `4.5` für int, `null`) → Fehler.
- Klasse: Text als JSON oder XMI (AUTO: XMI bei `<`), ein Objekt so wie es ist. Ist das Paket
  bekannt (EPackage-Registry, Engine-Option `classes`), Prüfung gegen die EClass: `eClass` gleich
  oder Unterklasse, nur bekannte Merkmale, Attributtypen, Pflichtmerkmale, enthaltene Objekte.
  Sonst nur „ist ein Objekt“. Ergebnis: einfaches JSON (die Engine reicht JSON weiter).
- Fehler: `FlowFailure` Art `cast`, Text `cast to boolean: "ja" is not a boolean (true or false)`
  → Exception-Ausgang der Box, aus der das Token zuletzt kam. Ohne Box: Ereignis `cast-failed`,
  das Token endet. Nie still.

**Prüfung** (Engine `validate`, Editor `types.ts`): Draht Node-RED → typisierter Eingang
„Cast nötig“, Objekt → Node-RED „Serialisierer nötig“ (bleiben). Ein Cast nimmt keinen
typisierten Wert außer `string` („keine Casts zwischen typisierten Werten“).

**Editor:** Palette „Ablauf“: „Serialisieren“, „Cast“. Knoten zeigt `→ Text · JSON` bzw.
`→ boolean`. Inspektor (`CodecPanel.vue`): Format; Zieltyp aus primitiven Typen und Klassen von
Katalog und Modellquellen. Wird ein Draht mit „Cast nötig“/„Serialisierer nötig“ abgelehnt,
bietet die Werkzeugleiste „Cast einfügen“ / „Serialisierer einfügen“: Knoten zwischen die Enden,
verdrahtet; der Cast bekommt den Typ des Eingangs.

**Live (17.11., Server :1898, `vplug-c:a`):** changes → an? → Node-RED function (`!payload`) →
Cast(boolean) → Log → setOn: 4 ms vom Wert bis zum Log, Steckdose 100 ms später aus. Auslösen
(OnOffCluster) → Serialisieren JSON → function → Log: `string: {"onOff":true,"onTime":0}`.
Function gibt `"vielleicht"` → Exception Art `cast` an der Box → Log „Fehler“.
