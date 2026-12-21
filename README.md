# herdr-baa

Voice for every coding agent in [Herdr](https://herdr.dev): hold Space in an agent's terminal to
dictate, and have its answers read aloud as they come. It works with any CLI agent for dictation
(Claude Code, Pi, Codex…) and reads Claude Code and Pi answers. Everything runs on your
Mac: whisper.cpp for dictation, Piper for the voice.

![herdr-baa](preview.png)

## What it does

- **Hold Space to dictate.** In an agent's terminal, hold Space and speak: the words appear in the
  agent's input as you speak, and the agent's cursor grows and shrinks with your voice. Release to
  get the final text, or have it sent at once (`Send when Space is released`). A short press still
  types a space; Escape cancels. Whisper is given the project's words, so names come out right.
- **Read answers aloud.** Turn it on in a terminal and each answer is read as the agent writes it,
  rewritten for the ear first (code, tables and commands are summed up, not read). Sending a message
  stops the reading; dictating silences it until the next answer. When the agent waits for you, it
  says so: its question and the choices, or the permission it needs, when its session already holds
  them (Claude Code writes them only once answered, so it just says it waits: see #2).
- **One place for it all.** `Voice: settings` in the command palette (⌘⇧P): dictation on or off,
  reading aloud on or off in the focused terminal, and the reading voice for each language.

## Install

macOS only for now. You need Herdr, Node 20+, and:

```sh
brew install sox whisper-cpp
mkdir -p ~/.local/share/whisper
curl -L -o ~/.local/share/whisper/ggml-large-v3-turbo-q5_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

For reading aloud, Piper and at least one voice (any from
[rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices), the `.onnx` with its `.onnx.json`):

```sh
uv tool install piper-tts
mkdir -p ~/.local/share/piper/voices && cd ~/.local/share/piper/voices
base=https://huggingface.co/rhasspy/piper-voices/resolve/main
curl -LO $base/en/en_US/ryan/medium/en_US-ryan-medium.onnx -LO $base/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json
curl -LO $base/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx -LO $base/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json
```

The rewrite for the ear uses the [Claude Code](https://claude.com/claude-code) CLI (`claude -p`,
Haiku). Without it, set `"rewrite": false` (below) and answers are read as plain text.

Then:

```sh
git clone https://github.com/plus-/herdr-baa && cd herdr-baa
./install.sh
```

It copies the mods into Herdr, installs the helper in `~/.local/share/herdr-baa`, checks the
microphone (macOS asks for access the first time) and binds Space in terminals. Run it again to update.

## Remove

```sh
./uninstall.sh
```

If Space ever stops typing in terminals, turn dictation off in `Voice: settings`, or delete
`"space"` from the `"terminal"` section of `~/.config/herdr-app/keys.json`.

## Settings

`~/.config/herdr-app/data/herdr-baa/settings.json`, all optional:

```json
{
  "dictation": { "model": "~/.local/share/whisper/ggml-large-v3-turbo-q5_0.bin", "language": "auto", "live": true, "send": false, "vocabulary": ["Okarito", "SOS"] },
  "speech": { "rewrite": true, "model": "haiku", "lengthScale": 1.0, "engine": "piper" }
}
```

- `dictation.language`: `auto`, or a code such as `fr`. `live`: words appear as you speak (needs `whisper-server`).
  `send`: releasing Space submits the dictated text, no Enter needed (also in `Voice: settings`).
  `vocabulary`: words whisper should know, on top of the ones it gets on its own: the project's name,
  branch and recent files, and the names and identifiers of the agent's conversation.
- `speech.rewrite`: rewrite answers for the ear with `claude -p`. `model`: the model it uses.
  `lengthScale`: Piper's speed (above 1 is slower). `engine`: `say` uses macOS's voices instead of Piper.

## How it works

- `baa-space` gets Space in terminals and holds the keyboard for a moment: a short press passes the
  space (and the keys typed meanwhile) on, a hold in an agent's terminal starts a dictation.
- `baa-dictation` records through the helper and edits the agent's input with backspaces and pastes
  (through the clipboard, given back at the end). A dictation lasts up to 10 minutes: past that, a
  notification says so and only the first 10 minutes are inserted.
- `baa-panel` is `Voice: settings`.
- `baad` (Node, on 127.0.0.1 with a token) records with sox, transcribes with whisper.cpp, follows the
  agents' session files (`~/.claude`, `~/.pi`) to read their answers, and speaks with Piper.

Privacy: audio and transcription stay on your Mac. With the rewrite on, each answer's text goes to
Claude through your own `claude` CLI, as your agent's answers already do.

## License

MIT.
