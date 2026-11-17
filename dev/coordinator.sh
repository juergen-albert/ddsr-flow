#!/usr/bin/env bash
# Start or restore the ddsr-flow coordinator (or a worker) as a Claude Code session.
#
#   dev/coordinator.sh                 coordinator: resume the last session, else start a new one
#   dev/coordinator.sh worker <name>   worker "ddsr-flow-<name>", same rule
#   dev/coordinator.sh ... --new       always start a new session (the old one stays on disk)
#   dev/coordinator.sh ... --here      run in this terminal, not in a new gnome-terminal window
#   dev/coordinator.sh ... --force     start even if the session seems to run
#
# The session id of each role is kept in .claude-sessions/<role> (not in git).
# If that session runs already, the script does nothing.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="$(dirname "$REPO")"
STATE="$REPO/.claude-sessions"
PROJECTS="$HOME/.claude/projects/$(printf '%s' "$REPO" | sed 's#[^A-Za-z0-9]#-#g')"

role="coordinator"; new=0; here=0; force=0
args=()
for a in "$@"; do
  case "$a" in
    --new) new=1 ;;
    --here) here=1 ;;
    --force) force=1 ;;
    *) args+=("$a") ;;
  esac
done
if [[ "${args[0]:-}" == "worker" ]]; then
  [[ -n "${args[1]:-}" ]] || { echo "usage: $0 worker <name>" >&2; exit 2; }
  role="worker-${args[1]}"
fi

if [[ "$role" == "coordinator" ]]; then
  name="ddsr-flow-koordinator"
  title="ddsr-flow Koordinator"
  prompt="Du bist der Koordinator für ddsr-flow. Lies docs/status.md, docs/coordinator-brief.md und docs/concept.md. Melde Markus kurz den Stand und die nächsten Schritte, dann arbeite weiter."
  role_text="You are the coordinator of ddsr-flow (session name ddsr-flow-koordinator). Talk to Markus in German. Write all messages to other agents in ASD-STE100 Simplified Technical English. Keep docs/status.md current after each step. Workers are sessions named ddsr-flow-<name>; start them with dev/coordinator.sh worker <name> --new."
else
  w="${role#worker-}"
  name="ddsr-flow-$w"
  title="ddsr-flow Worker $w"
  prompt="You are worker $w of ddsr-flow. Read docs/status.md and docs/coordinator-brief.md. Send a short ready message to ddsr-flow-koordinator. Then wait for a task."
  role_text="You are worker $w of ddsr-flow (session name $name). The coordinator is ddsr-flow-koordinator. Write all messages to agents in ASD-STE100 Simplified Technical English. Do only the task that the coordinator gives. Do not push. Report in max. ten lines."
fi

mkdir -p "$STATE"
idfile="$STATE/$role"
id="$(cat "$idfile" 2>/dev/null || true)"

# Is this role running? Look at claude processes in this repo: the id or the name in the
# command line is sure; a plain "claude" plus a transcript written in the last 10 minutes
# is probable (a session started by hand).
running=""
for p in $(pgrep -x claude 2>/dev/null; pgrep -f '(^|/)claude( |$)' 2>/dev/null); do
  [[ "$(readlink "/proc/$p/cwd" 2>/dev/null)" == "$REPO" ]] || continue
  cl="$(tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null)"
  if [[ ( -n "$id" && "$cl" == *"$id"* ) || "$cl" == *" $name "* ]]; then running="sure"; break; fi
  if [[ -n "$id" && -n "$(find "$PROJECTS/$id.jsonl" -mmin -10 2>/dev/null)" ]]; then running="probable"; fi
done
if [[ -n "$running" && $force -eq 0 ]]; then
  echo "$name runs already (session $id, $running). Use --force to start it anyway."
  exit 0
fi

claude_args=(-n "$name"
  --add-dir "$BASE/emf.services" "$BASE/daanse-board-ddsr" "$BASE/org.eclipse.daanse.board.app"
  --append-system-prompt "$role_text")

if [[ $new -eq 0 && -n "$id" && -f "$PROJECTS/$id.jsonl" ]]; then
  echo "Resume $name (session $id)."
  claude_args+=(--resume "$id")
else
  id="$(uuidgen)"
  echo "$id" > "$idfile"
  echo "Start new $name (session $id)."
  claude_args+=(--session-id "$id" "$prompt")
fi

cmd="cd $(printf '%q' "$REPO") && claude $(printf '%q ' "${claude_args[@]}")"

if [[ $here -eq 1 || -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] || ! command -v gnome-terminal >/dev/null; then
  exec zsh -ic "$cmd"
fi
gnome-terminal --title="$title" --working-directory="$REPO" -- zsh -ic "$cmd; exec zsh"
