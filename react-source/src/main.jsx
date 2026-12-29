import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Synth } from "./synth.js";
import "./style.css";

const notes = [
  [0,0,9,38],[1,0,22,68],[0,1,29,25],[1,1,41,54],
  [0,2,54,28],[1,2,63,69],[0,3,77,39],[1,3,90,62],
  [0,4,9,83],[1,4,36,82],[0,5,52,84],[1,5,72,17],[0,6,91,19]
].map(([track, degree, x, y], i) => ({
  track, degree, x, y, angle: (i * 19) % 39 - 19,
  key: (track ? "QWERTYUI" : "ASDFGHJK")[degree],
  name: ["До","Ре","Ми","Фа","Соль","Ля","Си"][degree],
  midi: 60 + track * 12 + [0,2,4,5,7,9,11][degree]
}));

const notesByCode = new Map(notes.map(note => ["Key" + note.key, note]));
const asset = name => import.meta.env.BASE_URL + name;
const voiceNames = ["Мягкий голос", "Звонкий голос"];

function trackView(synth, track, index) {
  const now = synth.audio?.currentTime ?? 0;
  const take = track.recording;
  const recording = Boolean(take && now >= take.start);
  const progress = recording ? (now - take.start) / synth.period :
    track.playing ? ((now - synth.epoch) % synth.period) / synth.period : 0;

  return {
    active: Boolean(take),
    recording,
    playing: track.playing,
    hasNotes: Boolean(track.notes.length),
    variation: Boolean(track.variation),
    currentMode: track.currentMode || 0,
    notes: track.notes,
    phase: track.variation ? track.variation.mode : null,
    status: recording ? "Идёт запись" : take ? "Ждём начала петли" :
      track.playing ? "Петля играет" : track.notes.length ? "Петля на паузе" : voiceNames[index],
    progress: Math.max(0, Math.min(1, progress))
  };
}

function NoteButton({ note, held, pulse, onPress, onRelease }) {
  const [ripples, setRipples] = useState(0);
  useEffect(() => {
    if (held) setRipples(value => value + 1);
  }, [held]);

  const caption = note.name + " · " + note.key;
  const type = note.track ? "star" : "shell";
  const style = {
    "--x": note.x + "%", "--y": note.y + "%", "--angle": note.angle + "deg",
    "--mobile-y": (note.track ? 5 : -5) + "px"
  };
  return (
    <button className={"note" + (held ? " held" : "") + (pulse ? " glowing" : "")} type="button" style={style}
      aria-label={note.name + " " + (note.track ? "морская звезда" : "ракушка") + ", " + note.key}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onPress(event.pointerId, note);
      }}
      onPointerUp={event => onRelease(event.pointerId)}
      onPointerCancel={event => onRelease(event.pointerId)}
      onLostPointerCapture={event => onRelease(event.pointerId)}
      onClick={event => {
        if (event.detail !== 0) return;
        const id = Symbol();
        onPress(id, note);
        window.setTimeout(() => onRelease(id), 160);
      }}>
      {(pulse || ripples > 0) && <span className="ripple" key={pulse ? "p" + pulse.id : "h" + ripples} aria-hidden="true" />}
      <img alt="" draggable="false" src={asset(type + "-" + (note.degree + 1) + ".png")} />
      <small>{caption}</small>
    </button>
  );
}

function LoopPanel({ index, track, synth, onError }) {
  const run = action => Promise.resolve().then(action).catch(onError);
  const mode = track.recording ? "recording" : track.playing ? "playing" : "idle";
  return (
    <article data-track={index} data-mode={mode} style={{ "--progress": track.progress }}>
      <div className="track-title">
        <img alt="" src={asset(index ? "star.png" : "shell.png")} />
        <div><h2>{index ? "Морские звёзды" : "Ракушки"}</h2><p data-state role="status">{track.status}</p></div>
      </div>
      <div className="steps" aria-label="Рисунок петли: восемь восьмых">
        {Array.from({ length: 8 }, (_, step) => {
          const occupied = track.notes.some(note => Math.min(7, Math.floor(note.offset / synth.period * 8)) === step);
          const active = (track.playing || track.recording) && Math.min(7, Math.floor(track.progress * 8)) === step;
          return <span key={step} data-filled={occupied} data-active={active} className={step % 2 === 0 ? "beat" : ""} />;
        })}
      </div>
      <div className="progress"><span /></div>
      <div className="controls">
        <button data-record aria-pressed={track.active} onClick={() => run(() => synth.record(index))}>
          {track.active ? "Отменить запись" : "● Запись"}
        </button>
        <button data-toggle disabled={!track.hasNotes} onClick={() => run(() => synth.toggle(index))}>
          {track.playing ? "Пауза" : "Играть"}
        </button>
        <button data-vary disabled={!track.playing || track.active || track.variation}
          onClick={() => synth.vary(index)}>
          {track.variation ? "На след. такте…" : "≈ Течение"}
        </button>
        <button data-restore disabled={!track.playing || !track.currentMode || track.active || track.variation} onClick={() => synth.vary(index, true)}>Вернуть</button>
        <button data-clear disabled={!track.hasNotes && !track.active} onClick={() => synth.clear(index)}>
          Очистить
        </button>
      </div>
      <p className="current-status">{track.variation ? "Течение меняется на границе такта" : ["Исходный ритм", "Течение · сдвиг на восьмую", "Течение · волна"][track.currentMode]}</p>
    </article>
  );
}

function App() {
  const [volume, setVolume] = useState(.65);
  const [tide, setTide] = useState(.25);
  const [error, setError] = useState("");
  const [, refresh] = useState(0);
  const held = useRef(new Map());
  const engine = useRef(null);

  if (engine.current === null) engine.current = new Synth(() => refresh(value => value + 1));
  const synth = engine.current;
  const reportError = () => setError("Не удалось включить звук. Попробуй нажать на ноту ещё раз.");

  useEffect(() => {
    function down(event) {
      const note = notesByCode.get(event.code);
      if (!note || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches?.("input:not([type=range]), textarea, select, [contenteditable=true]")) return;
      event.preventDefault();
      press(event.code, note);
    }
    const up = event => release(event.code);
    const blur = () => [...held.current.keys()].forEach(release);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      window.clearInterval(synth.timer);
      void synth.audio?.close();
    };
  }, [synth]);

  function press(id, note) {
    if (held.current.has(id)) return;
    held.current.set(id, note.key);
    refresh(value => value + 1);
    synth.press(id, note.track, note.midi).catch(reportError);
  }

  function release(id) {
    if (held.current.delete(id)) refresh(value => value + 1);
    synth.release(id);
  }

  const pulses = synth.activePulses();
  return (
    <main>
      <div className="tide-water" aria-hidden="true" style={{ "--tide": tide }} />
      <header>
        <div><p className="eyebrow">ДВУХГОЛОСНЫЙ СИНТЕЗАТОР</p><h1>Море звучит</h1><p className="subtitle">Собери своё море из двух звуковых течений.</p></div>
        <div className="mix-controls">
        <label className="volume">Громкость
          <input type="range" min="0" max="1" value={volume} step=".01" onChange={event => {
            const next = Number(event.currentTarget.value);
            setVolume(next);
            synth.setLevel(next);
          }} />
        </label>
        <label className="tide-control"><span>Прилив <output>{Math.round(tide * 100)}%</output></span>
          <input type="range" min="0" max="1" value={tide} step=".01" aria-label="Прилив" onChange={event => {
            const next = Number(event.currentTarget.value);
            setTide(next);
            synth.setTide(next);
          }} />
          <small><span>Отлив</span><span>Глубина</span></small>
        </label>
        </div>
      </header>
      <section className="field" aria-label="Музыкальные ноты">
        {notes.map(note => <NoteButton key={note.key} note={note}
          held={[...held.current.values()].includes(note.key)}
          pulse={pulses.filter(p => p.track === note.track && p.midi === note.midi).at(-1)}
          onPress={press} onRelease={release} />)}
      </section>
      <p className="hint">Коснись фигурки или нажми её клавишу · Запиши петли и меняй течение</p>
      <section className="deck" aria-label="Петли">
        {synth.tracks.map((track, index) => <LoopPanel key={index} index={index}
          track={trackView(synth, track, index)} synth={synth} onError={reportError} />)}
      </section>
      <p className="foot">Петли по 4 доли · 90 BPM · Прилив меняет глубину звука</p>
      <p id="error" role="alert">{error}</p>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
