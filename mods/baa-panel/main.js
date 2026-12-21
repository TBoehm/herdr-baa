// baa-panel: the palette's "Voice: settings", all of herdr-baa in one place:
// - dictation: whether holding Space dictates (keys.json's Space binding in terminals, to baa-space),
//   and whether releasing it sends (settings.json's dictation.send);
// - reading: whether the focused terminal's agent has its answers read aloud as they come (baad then
//   follows the agent's session);
// - the Piper voices installed, by language: a click makes one read its language from now on, and it
//   says so in its own voice (voices.json).

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, hc, home, props, readTextFile, theme, writeTextFile } from "herdr";

const START_WAIT_MS = 4000;
const DATA = () => `${appHome()}/data/herdr-baa`;
const KEYS = () => `${appHome()}/keys.json`;
const SETTINGS = () => `${DATA()}/settings.json`;
const OURS = (b) => b?.command === "mod.open" && b?.args?.name === "baa-space";
const BAAD = () => `${home()}/.local/share/herdr-baa/baad`;

export default class VoicePanel extends View {
  init(_props, cx) {
    this.list = null;
    this.error = null;
    this.terminal = null; // hc get --json of the focused terminal
    this.on = null; // auto-read there
    this.why = null; // why it can't be turned on there
    this.dictation = null; // Space bound to baa-space
    this.dictationWhy = null;
    this.send = null; // settings.json's dictation.send
    this.sendWhy = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const keys = JSON.parse((await readTextFile(KEYS())) ?? "{}");
        this.dictation = OURS(keys.terminal?.space);
        this.send = JSON.parse((await readTextFile(SETTINGS())) ?? "{}").dictation?.send === true;
        this.baad = await connect(cx);
        const t = focused()?.terminal;
        if (t) {
          const got = await hc(["get", t, "--json"]);
          if (got.code === 0) this.terminal = JSON.parse(got.stdout);
          this.on = (await call(this.baad, "POST", "/speech/state", { address: this.terminal?.address ?? t })).on;
        }
        this.list = await call(this.baad, "GET", "/speech/voices");
      } catch (e) {
        this.error = message(e);
      }
      cx.notify();
    });
  }

  toggle(cx) {
    if (!this.terminal) return;
    cx.spawn(async (cx) => {
      try {
        this.on = (await call(this.baad, "POST", "/speech/auto", { terminal: this.terminal })).on;
        this.why = null;
      } catch (e) {
        this.why = message(e);
      }
      cx.notify();
    });
  }

  pick(id, cx) {
    cx.spawn(async (cx) => {
      try {
        this.list = await call(this.baad, "POST", "/speech/voice", { id });
      } catch (e) {
        this.error = message(e);
      }
      cx.notify();
    });
  }

  // Adds or removes keys.json's Space binding in terminals; refuses when Space is bound to something else.
  toggleDictation(cx) {
    cx.spawn(async (cx) => {
      try {
        const before = await readTextFile(KEYS());
        const keys = before ? JSON.parse(before) : {};
        const term = (keys.terminal ??= {});
        const on = OURS(term.space);
        if (!on && term.space) throw new Error(`Space is already bound to ${JSON.stringify(term.space)} in keys.json`);
        if (on) delete term.space;
        else term.space = { command: "mod.open", args: { name: "baa-space" } };
        await writeTextFile(KEYS(), `${JSON.stringify(keys, null, 2)}\n`, before);
        this.dictation = !on;
        this.dictationWhy = null;
      } catch (e) {
        this.dictationWhy = message(e);
      }
      cx.notify();
    });
  }

  toggleSend(cx) {
    cx.spawn(async (cx) => {
      try {
        const before = await readTextFile(SETTINGS());
        const s = before ? JSON.parse(before) : {};
        const send = s.dictation?.send !== true;
        (s.dictation ??= {}).send = send;
        await writeTextFile(SETTINGS(), `${JSON.stringify(s, null, 2)}\n`, before);
        this.send = send;
        this.sendWhy = null;
      } catch (e) {
        this.sendWhy = message(e);
      }
      cx.notify();
    });
  }

  sections(t) {
    const name = this.terminal ? `${this.terminal.title || this.terminal.address} · ${this.terminal.address}` : "No terminal focused";
    return v_flex().gap(14).pb(12).border_b_1().border_color(t.input)
      .child(setting(t, "dictation", "Hold Space to dictate", "In every agent's terminal; a short press types a space",
        this.dictation === true, (cx) => this.toggleDictation(cx), this.dictationWhy))
      .child(setting(t, "send", "Send when Space is released", "The dictated text is submitted, no Enter needed",
        this.send === true, (cx) => this.toggleSend(cx), this.sendWhy))
      .child(setting(t, "reading", "Read answers aloud here", name,
        this.on === true, this.terminal ? (cx) => this.toggle(cx) : null, this.why));
  }

  render() {
    const t = theme();
    let body = v_flex().id("baa-panel").size_full().p(16).gap(12).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().justify_between().items_center()
        .child(div().font_medium().text_size(14).child("Voice settings"))
        .child(div().id("close").px(6).rounded(4).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.input))
          .on_click(() => closeOverlay(props()?.overlay)).child("Esc")));
    if (this.error) return body.child(div().text_color(t.blocked).child(this.error));
    if (!this.list) return body.child(div().text_color(t.muted).child("Loading…"));
    body = body.child(this.sections(t));
    const { voices, chosen, engine } = this.list;
    if (engine !== "piper") return body.child(div().text_color(t.muted).child("Reading uses macOS's say: set speech.voice in settings.json"));
    if (!voices.length) return body.child(div().text_color(t.muted).child("No Piper voice installed in ~/.local/share/piper/voices"));
    const langs = [...new Set(voices.map((v) => v.lang))];
    const groups = langs.map((lang) => v_flex().gap(2)
      .child(div().text_size(11).text_color(t.muted).pb(2).child(voices.find((v) => v.lang === lang).language))
      .children(voices.filter((v) => v.lang === lang).map((v) => {
        const on = chosen[lang] === v.id;
        return h_flex().id(`v-${v.id}`).px(10).py(6).gap(8).items_center().rounded(6).cursor_pointer()
          .when(on, (e) => e.bg(t.input)).hover((s) => s.bg(t.input))
          .on_click((_e, cx) => this.pick(v.id, cx))
          .child(div().w(14).text_color(t.accent).child(on ? "✓" : ""))
          .child(div().flex_1().child(v.name))
          .child(div().text_size(11).text_color(t.muted).child(v.quality));
      })));
    return body.child(div().text_size(12).text_color(t.muted).child("Reading voice: click one to hear it, it reads its language from now on."))
      .child(v_flex().id("voices").flex_1().gap(12).overflow_y_scroll().children(groups));
  }
}

async function call(v, method, path, body) {
  const r = await fetch(`http://127.0.0.1:${v.port}${path}`, {
    method,
    headers: { "x-token": v.token, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await r.json();
  if (!r.ok) throw new Error(out?.error ?? `baad answered ${r.status}`);
  return out;
}

/** baad's port and token, starting it when it doesn't answer. */
async function connect(cx) {
  const read = async () => {
    try {
      const st = JSON.parse((await readTextFile(`${DATA()}/daemon.json`)) ?? "null");
      if (!st) return null;
      const r = await fetch(`http://127.0.0.1:${st.port}/health`, { headers: { "x-token": st.token } });
      return r.ok ? st : null;
    } catch {
      return null;
    }
  };
  const up = await read();
  if (up) return up;
  // Only the helper goes to the background, with no tie to exec's pipes: exec returns at once.
  await exec("sh", ["-c", 'mkdir -p "$2"; nohup "$1" >>"$2/baad.out" 2>&1 </dev/null &', "sh", BAAD(), DATA()]);
  const end = Date.now() + START_WAIT_MS;
  while (Date.now() < end) {
    const st = await read();
    if (st) return st;
    await cx.sleep(100);
  }
  throw new Error("The voice helper didn't start: run install.sh again");
}

/** A setting's row: its title and what it applies to, ON or OFF in words, and a switch. */
function setting(t, id, title, detail, on, toggle, why) {
  const sw = h_flex().id(`${id}-switch`).w(40).h(22).p(2).rounded(11).cursor_pointer()
    .bg(on ? t.accent : t.input).when(on, (e) => e.justify_end())
    .on_click((_e, cx) => toggle?.(cx))
    .child(div().w(18).h(18).rounded(9).bg(t.popover).shadow_sm());
  const row = h_flex().gap(10).items_center()
    .child(v_flex().flex_1().gap(2)
      .child(div().font_medium().child(title))
      .child(div().text_size(11).text_color(t.muted).child(detail)))
    .child(div().text_size(11).font_medium().text_color(on ? t.accent : t.muted).child(on ? "ON" : "OFF"))
    .when(Boolean(toggle), (e) => e.child(sw));
  return v_flex().gap(4).child(row).when(Boolean(why), (e) => e.child(div().text_size(11).text_color(t.blocked).child(why)));
}

function message(e) {
  return String(e?.message ?? e).replace(/^Error: /, "");
}
