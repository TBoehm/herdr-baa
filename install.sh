#!/bin/sh
# Installs herdr-baa into the Herdr app: hold Space in an agent's terminal to dictate, and have
# its answers read aloud as they come ("Voice: settings" in the palette).
#   ./install.sh               install or update
#   ./uninstall.sh             remove everything (the Space binding first)
set -eu

here=$(cd "$(dirname "$0")" && pwd)
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
data="$app/data/herdr-baa"
lib="$HOME/.local/share/herdr-baa"
say() { printf 'herdr-baa: %s\n' "$*"; }
die() { printf 'herdr-baa: %s\n' "$*" >&2; exit 1; }

[ "$(uname)" = Darwin ] || die "macOS only for now (the paste goes through pbcopy)"
[ -d "$app" ] || die "no Herdr app home at $app: install Herdr and start it once"
command -v herdr-app >/dev/null 2>&1 || die "herdr-app not found in PATH"
node=$(command -v node) || die "node not found: Node 20 or newer is needed"
"$node" -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' || die "Node 20 or newer is needed ($("$node" --version))"
command -v rec >/dev/null 2>&1 || die "sox's rec not found: brew install sox"
command -v whisper-cli >/dev/null 2>&1 || die "whisper.cpp not found: brew install whisper-cpp"

# --- herdr-voice, its earlier name: its helper stopped, its settings and voices kept ------------
old="$app/data/herdr-voice"
if [ -d "$old" ]; then
  [ -f "$app/keys.json" ] && "$node" -e '
    const fs = require("fs"), f = process.argv[1], keys = JSON.parse(fs.readFileSync(f, "utf8"));
    const b = keys.terminal?.space;
    if (!(b?.command === "mod.open" && b?.args?.name === "voice-space")) process.exit(0);
    delete keys.terminal.space;
    fs.writeFileSync(f + ".tmp", JSON.stringify(keys, null, 2) + "\n");
    fs.renameSync(f + ".tmp", f);
  ' "$app/keys.json"
  if [ -f "$old/daemon.json" ]; then
    pid=$("$node" -e 'try { console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).pid) } catch {}' "$old/daemon.json")
    [ -n "$pid" ] && kill "$pid" 2>/dev/null
  fi
  if [ -d "$data" ]; then rm -rf "$old"; else mv "$old" "$data" && rm -f "$data/daemon.json"; fi
  [ -f "$data/keys.before-herdr-voice.json" ] && mv "$data/keys.before-herdr-voice.json" "$data/keys.before-herdr-baa.json"
  rm -rf "$HOME/.local/share/herdr-voice" "$app/mods/voice-space" "$app/mods/voice-dictation" "$app/mods/voice-panel"
  say "herdr-voice is now herdr-baa: its settings, voices and auto-read terminals are kept"
fi

# --- settings: the whisper model, once ---------------------------------------------------------
mkdir -p "$data"
if [ ! -f "$data/settings.json" ]; then
  model=""
  for m in "$HOME"/.local/share/whisper/ggml-large-v3-turbo*.bin "$HOME"/.local/share/whisper/ggml-*.bin; do
    [ -f "$m" ] && { model=$m; break; }
  done
  [ -n "$model" ] || die "no whisper model in ~/.local/share/whisper: download one, e.g.
  mkdir -p ~/.local/share/whisper && curl -L -o ~/.local/share/whisper/ggml-large-v3-turbo-q5_0.bin \\
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin"
  live=false; command -v whisper-server >/dev/null 2>&1 && live=true
  "$node" -e 'const [f, model, live] = process.argv.slice(1);
    require("fs").writeFileSync(f, JSON.stringify({ dictation: { model, language: "auto", live: live === "true" } }, null, 2) + "\n")' \
    "$data/settings.json" "$model" "$live"
  say "settings: $data/settings.json (model $(basename "$model"))"
fi

# --- the helper ---------------------------------------------------------------------------------
mkdir -p "$lib"
cp "$here/daemon/baad.mjs" "$here/daemon/speech.mjs" "$here/daemon/sessions.mjs" "$here/daemon/auto.mjs" "$here/daemon/vocab.mjs" "$lib/"
printf '#!/bin/sh\nexec "%s" "%s/baad.mjs" "$@"\n' "$node" "$lib" > "$lib/baad"
chmod +x "$lib/baad"
if [ -f "$data/daemon.json" ]; then
  pid=$("$node" -e 'try { console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).pid) } catch {}' "$data/daemon.json")
  [ -n "$pid" ] && kill "$pid" 2>/dev/null && say "stopped the running helper (pid $pid): the next dictation starts the new one"
fi

# --- the mods -----------------------------------------------------------------------------------
for m in baa-space baa-dictation baa-panel; do
  rm -rf "$app/mods/$m.new" && cp -R "$here/mods/$m" "$app/mods/$m.new"
  rm -rf "$app/mods/$m" && mv "$app/mods/$m.new" "$app/mods/$m"
  herdr-app check "$app/mods/$m" >/dev/null 2>&1 || { herdr-app check "$app/mods/$m"; die "mods/$m doesn't load"; }
done
rm -rf "$app/mods/voice-pill" "$app/mods/voice-read" "$app/mods/voice-voices" "$app/mods/voice-toggle" # earlier versions' mods
say "mods: baa-space, baa-dictation, baa-panel (checked)"

# --- reading aloud (optional) --------------------------------------------------------------------
if [ -x "$HOME/.local/bin/piper" ] || command -v piper >/dev/null 2>&1; then
  ls "$HOME"/.local/share/piper/voices/*.onnx >/dev/null 2>&1 || say "reading aloud: no Piper voice in ~/.local/share/piper/voices (see README)"
else
  say "reading aloud needs Piper: uv tool install piper-tts, and a voice (see README)"
fi

# --- auto-read ----------------------------------------------------------------------------------
# The helper follows the terminals auto-read was on in: it starts again now rather than at the next use.
if [ -s "$data/auto.json" ] && ! grep -q '"terminals":\[\]' "$data/auto.json"; then
  nohup "$lib/baad" >>"$data/baad.out" 2>&1 </dev/null &
  say "auto-read: the helper is back, following its terminals"
fi

# --- the microphone -----------------------------------------------------------------------------
if out=$("$lib/baad" --selftest 2>&1); then
  case $out in
    *'"loudest":0}'*) say "the microphone records only silence: check System Settings → Privacy & Security → Microphone" ;;
    *) say "microphone: ok ($out)" ;;
  esac
else
  say "microphone check failed: $out"
fi

# --- Space, last --------------------------------------------------------------------------------
[ -f "$data/keys.before-herdr-baa.json" ] || cp "$app/keys.json" "$data/keys.before-herdr-baa.json" 2>/dev/null || true
"$node" -e '
  const fs = require("fs"), f = process.argv[1];
  const keys = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
  const term = (keys.terminal ??= {});
  const ours = (b) => b?.command === "mod.open" && b?.args?.name === "baa-space";
  if (ours(term.space)) process.exit(0);
  if (term.space) { console.error("Space is already bound in keys.json: " + JSON.stringify(term.space)); process.exit(2); }
  term.space = { command: "mod.open", args: { name: "baa-space" } };
  fs.writeFileSync(f + ".tmp", JSON.stringify(keys, null, 2) + "\n");
  fs.renameSync(f + ".tmp", f);
' "$app/keys.json" || die "Space left as it was"
say "done: hold Space in an agent's terminal (Claude Code, Pi, Codex…) and speak; release to insert."
say "palette (cmd-shift-p): \"Voice: settings\" (dictation, reading aloud, voices). Remove: ./uninstall.sh"
