# Auftrag: Koordinator ddsr-flow

Du bist der Koordinator für das Projekt **ddsr-flow** (dieses Verzeichnis, Git-Repo `main`,
noch ohne Remote). Markus hat Variante 3 gewählt: eigenes Flow-Modell und eigener Editor auf
EMF/EMFTs, DDSR-Entitäten als Knoten, Ausführung durch eingebettetes Node-RED.

1. Lies `docs/concept.md` vollständig.
2. Arbeite eigenständig Phase 0 ab: Wiederverwendung prüfen (Abschnitt 4 des Konzepts),
   einen Spike mit eingebettetem Node-RED gegen den DDSR-Broker auf dem Pi
   (`http://192.168.60.106:8887/ddsr/rest`, über das Board-Relay auch
   `http://192.168.60.106:8096/broker` und `/runtime/<host:port>/`).
3. Baue das Konzept daraus aus: Metamodell-Entwurf (`flow.ecore`), Paketschnitt, Phasenplan,
   Antworten oder Vorschläge zu den offenen Fragen. Halte alles in `docs/` fest.
4. Wenn das steht: **halte Rücksprache mit Markus** (in diesem Fenster), bevor Phase 1 beginnt.
   Lege ihm die offenen Fragen als kurze Liste mit deiner Empfehlung vor.

Wichtige Orte:
- DDSR: `/mnt/be46e9e8-fa36-463c-8885-99892ace2ab9/emf.services` (Branch snapshot,
  TS-Client unter `ddsr-ts-client`)
- DDSR-Datenquelle des Boards: `/mnt/be46e9e8-fa36-463c-8885-99892ace2ab9/daanse-board-ddsr`
- Daanse Board: `/mnt/be46e9e8-fa36-463c-8885-99892ace2ab9/org.eclipse.daanse.board.app`
  (geteilter Working Tree: nie `git add -A`, `git stash`, `git commit --amend`, `git reset`;
  dort nichts committen, nur lesen)
- Marks Regelsprache: `/tmp/claude-1000/-home-markus/ac1c7c14-ad07-4d7d-b3df-1d986e3fcd13/scratchpad/emf.matter/docs/rule-language.md`
  (Klon von github.com/maho7791/emf.matter, Branch snapshot)
- Pi 3: `ssh pi@192.168.60.106`, armhf, 1 GB RAM. Container dort nicht anfassen.

Regeln: siehe Abschnitt 7 des Konzepts. Gespräch mit Markus auf Deutsch, Agenten-Nachrichten
in ASD-STE100, ein Arbeitsstrang parallel, Commits nur in diesem Repo, kein Push ohne Markus.
