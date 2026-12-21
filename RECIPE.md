# herdr-baa

Voice for coding agents in Herdr's terminals. Hold Space in an agent's terminal and speak: your words
appear in the agent's own input as you speak, and the agent's cursor grows and shrinks with your voice;
release and the final text stays there, not sent. Turn reading on in a terminal and each answer the
agent writes is read aloud as it comes, in a natural voice. One palette command, `Voice: settings`,
holds it all.

![herdr-baa](preview.png)

## What you see

- **Nothing new on screen while you work.** The mods have no pane of their own (`"place": "none"`).
- **Dictating**, in the agent's input line: the words heard so far, then the agent's cursor, standing
  on a block character (`▆ ▅ ▄ ▃ ▂ ▁` or a space). The cursor draws it inverted, so it reads as a
  cursor shortened from the bottom: a thin band at the top in silence, a full block on a loud voice.
- **Voice: settings**, a 440×540 dialog in the theme's `popover` color, 16px padding, 13px text:
  - a title row: `Voice settings`, and `Esc` (muted, clickable) on the right;
  - two setting rows, each with a medium title, an 11px muted detail line, `ON` (accent) or `OFF`
    (muted) in words, and a 40×22 switch (accent track when on, `input` when off, an 18px round knob
    in `popover` with a small shadow, right when on): `Hold Space to dictate` ("In every agent's
    terminal; a short press types a space"), and `Read answers aloud here` (the focused terminal's
    title and address, e.g. `Claude Code · t6b`); a 1px `input` line under them;
  - a muted line, then the Piper voices grouped by language (the language's native name, 11px muted),
    one 6px-rounded row each: a `✓` in the accent color for the chosen one, the voice's name, its
    quality on the right (11px muted); the chosen row and hovered rows on an `input` background.
    The list scrolls.

## How it behaves

- **Space in a terminal** opens `baa-space` (an invisible 1×1 window overlay, which takes the
  keyboard: a dialog would dim the window on every space).
  - Released within 300ms: the terminal gets its space, then every key typed meanwhile, in order.
  - Held 300ms in an agent's terminal (one listed by `agents()`): a dictation. In any other terminal,
    a long press is just a space.
  - Key repeats keep the hold alive; no repeat for 400ms counts as released (a lost key-up).
  - Escape during the dictation cancels it: what it wrote is erased.
  - After the release it keeps the keyboard until the final text is in (at most 30s), queueing keys,
    then sends them.
- **A dictation** (`baa-dictation`, an invisible window overlay): starts the helper if needed,
  records, polls the partial transcript every 70ms and rewrites the dictation's part of the input:
  backspaces to where the old and new text differ, then a paste of the rest, the cursor-level block
  last with the cursor moved left onto it. At the release: the cursor breathes (the blocks back and
  forth) while the last words are transcribed, then the final text plus one space, cursor after it.
  Silence or a made-up transcript (`you`, `[Music]`, `*sigh*`…) inserts nothing. An error erases what
  was written and shows a toast. The clipboard is read once at the start and given back at the end.
- **Reading aloud**, on in a terminal: the helper follows that agent's session file; each new answer
  block is rewritten for the ear by `claude -p` (Haiku) in one session per turn, synthesized sentence
  by sentence with Piper in the voice chosen for the answer's language, and played. The person's next
  message stops it; a dictation silences it until the agent's next turn; the end of the turn (the
  terminal's status leaves `working`) lets it finish. It stays on across restarts.
- **Voice: settings**: the switches act at once. A click on a voice saves it for its language and the
  voice says a sample sentence.

## Built from

- `mods/baa-space` (`mod.json` overlay `kind: "window"`, `frame: "none"`, 1×1): `cx.focus_handle()`,
  `on_key_down`/`on_key_up`, `focused()`, `agents()`, `openOverlay({ mod: "baa-dictation", kind:
  "window", frame: "none", width: 1, height: 1 })`, `setShared`/`shared("herdr-baa.hold")` (`{ id,
  target, phase: down | up | cancel | done }`), `terminal.send_key` (ASCII keys by name),
  `terminal.paste` for other characters, `pane.focus`, `closeOverlay`.
- `mods/baa-dictation`: `fetch` to the helper, `exec("sh", …pbcopy/pbpaste with LC_ALL=en_US.UTF-8)`,
  `terminal.paste {}`, `terminal.send_key` (`backspace`, `left`, `right`), `notify`.
- `mods/baa-panel` (`kind: "dialog"`, palette entry `Voice: settings`): `hc(["get", t, "--json"])`,
  `readTextFile`/`writeTextFile` on `keys.json` (adds or removes `terminal.space` →
  `mod.open {name: "baa-space"}`), `theme()`, `h_flex`/`v_flex` from `gpui-base`.
- `daemon/baad.mjs`, a Node HTTP server on 127.0.0.1 (port and token in
  `data/herdr-baa/daemon.json`, mode 0600), started by the mods with
  `nohup ~/.local/share/herdr-baa/baad &`, exiting after 30 idle minutes unless reading is on:
  `rec` (sox, 16 kHz mono) → `whisper-server` kept warm (partials every 400ms) or `whisper-cli`, with
  `vocab.mjs`'s prompt (repo, branch, recent files, the conversation's names, `dictation.vocabulary`);
  `speech.mjs` (rewrite, Piper, `afplay`), `sessions.mjs` (Claude Code: `~/.claude/sessions/<pid>.json`
  → `~/.claude/projects/*/<sessionId>.jsonl`; Pi: the latest `~/.pi/agent/sessions/--<cwd>--/*.jsonl`;
  any other agent: its `--session <file>.jsonl` argument), `auto.mjs` (polls the files every 400ms, `hc get` every 1s;
  status `blocked` → the question and its choices, or the permission, read as written in the
  question's language and voice; Claude Code writes the question only once answered, so the
  generic sentence instead, in the last answer's language: #2).
- `install.sh` / `uninstall.sh`; `keys.json` holds the Space binding.

## Watch out

- `exec` waits for stdout to close: a helper started as `sh -c 'a && nohup x &'` holds the pipe and
  blocks 30s. Start it as `nohup "$1" >>log 2>&1 </dev/null &` alone.
- `pbcopy`/`pbpaste` need `LC_ALL=en_US.UTF-8`, or accents come out as MacRoman (`ç` → `√ß`).
- `terminal.send_key` refuses `é`, `à`, `ç`…: paste them, and keep the overlay focused until the paste
  is done or later keys overtake it.
- An overlay without `kind: "window"` dims the whole window: visible on every space.
- A rejected `keys.json` binding eats the key; every write to `keys.json` rebuilds the keymap and can
  drop bindings other mods added at runtime.
- `herdr-app check` runs `init`: return early when `checking()`.
- The terminal cursor can't be hidden or colored: the level lives under it as an inverted block.
  Upper-block characters (U+1FB82…) would grow it from the bottom but zsh prints them as `<0001fb86>`.
- Herdr gives no pixel position for a terminal's cursor: nothing can be drawn beside it.
- Claude Code writes an answer's text block to its session file once the block is complete: the
  reading starts at each block's end, not word by word. Pastes over ~200 characters are split (some
  agents fold long pastes into a token).
- Two terminals reading at once share one reading. macOS only (pbcopy, afplay).

## Done when

- A short Space press in any terminal types one space; `a b` typed fast arrives as `a b`; `été` typed
  right after a space arrives in order.
- Holding Space in Claude Code or Pi and saying a sentence shows the words in the input while speaking,
  the cursor's height changing with the voice, and leaves the sentence plus a space, unsent, after
  the release; the clipboard holds what it held before.
- Escape during a dictation leaves the input as it was.
- With reading on in a Claude Code terminal, asking a question gets the answer read aloud within a few
  seconds of its first text block; sending a new message stops it.
- `Voice: settings` shows ON/OFF for both settings, the switches change them (`keys.json` gains or
  loses `terminal.space`), and clicking a voice plays its sample and moves the `✓`.
