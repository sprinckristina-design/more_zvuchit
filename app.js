const field = document.querySelector(".field");
const tracks = [...document.querySelectorAll("[data-track]")];
const slider = document.querySelector(".volume input");
const error = document.querySelector("#error");
const synth = new Synth(render);
const controls = new Map();
const held = new Map();
const notes = [
  [0,0,9,38],[1,0,19,68],[0,1,29,25],[1,1,41,54],
  [0,2,54,28],[1,2,63,69],[0,3,77,39],[1,3,90,62],
  [0,4,11,80],[1,4,36,82],[0,5,52,84],[1,5,72,17],[0,6,91,19]
];
const names = ["До","Ре","Ми","Фа","Соль","Ля","Си"];
const scale = [0,2,4,5,7,9,11];

for (const [index,[track,degree,x,y]] of notes.entries()) {
  const key = (track ? "QWERTYUI" : "ASDFGHJK")[degree];
  const note = document.createElement("button");
  note.className = "note";
  note.type = "button";
  note.style.setProperty("--x", x + "%");
  note.style.setProperty("--y", y + "%");
  note.style.setProperty("--angle", ((index * 19) % 39 - 19) + "deg");
  note.style.setProperty("--mobile-y", (index % 2 ? 5 : -5) + "px");
  note.setAttribute("aria-label", names[degree] + " " + (track ? "морская звезда" : "ракушка") + ", " + key);
  note.innerHTML = '<img alt="" draggable="false" src="' + (track ? "star-" : "shell-") + (degree + 1) + ".png" + '"><small>' + names[degree] + ' · ' + key + '</small>';
  const midi = 60 + track * 12 + scale[degree];
  const play = id => {
    held.set(id, note);
    note.classList.add("held");
    note.classList.remove("ripple");
    void note.offsetWidth;
    note.classList.add("ripple");
    synth.press(id, track, midi).then(applyVolume).catch(showError);
  };
  controls.set("Key" + key, play);
  note.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    note.setPointerCapture(event.pointerId);
    play(event.pointerId);
  });
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) {
    note.addEventListener(type, event => release(event.pointerId));
  }
  note.addEventListener("click", event => {
    if (event.detail !== 0) return;
    const id = Symbol();
    play(id);
    setTimeout(() => release(id), 160);
  });
  field.append(note);
}

function release(id) {
  const note = held.get(id);
  held.delete(id);
  if (note && ![...held.values()].includes(note)) note.classList.remove("held");
  synth.release(id);
}

function showError() {
  error.textContent = "Не удалось включить звук. Попробуй нажать на ноту ещё раз.";
}

function applyVolume() {
  if (synth.volume) synth.volume.gain.setTargetAtTime(Number(slider.value), synth.audio.currentTime, .02);
}

function render() {
  const now = synth.audio?.currentTime ?? 0;
  synth.tracks.forEach((track,index) => {
    const card = tracks[index];
    const take = track.recording;
    const recording = take && now >= take.start;
    const state = recording ? "Идёт запись" : take ? "Ждём начала петли" :
      track.playing ? "Петля играет" : track.notes.length ? "Петля на паузе" :
      index ? "Звонкий голос" : "Мягкий голос";
    const label = card.querySelector("[data-state]");
    if (label.textContent !== state) label.textContent = state;
    card.dataset.mode = recording ? "recording" : track.playing ? "playing" : "idle";
    const progress = recording ? (now - take.start) / synth.period : track.playing ?
      ((now - synth.epoch) % synth.period) / synth.period : 0;
    card.style.setProperty("--progress", Math.max(0, Math.min(1, progress)));
    const rec = card.querySelector("[data-record]");
    rec.textContent = take ? "Отменить запись" : "● Запись";
    rec.setAttribute("aria-pressed", Boolean(take));
    const toggle = card.querySelector("[data-toggle]");
    toggle.textContent = track.playing ? "Пауза" : "Играть";
    toggle.disabled = !track.notes.length;
    card.querySelector("[data-clear]").disabled = !track.notes.length && !take;
  });
}

window.addEventListener("keydown", event => {
  const play = controls.get(event.code);
  if (!play || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches("input")) return;
  event.preventDefault();
  play(event.code);
});
window.addEventListener("keyup", event => release(event.code));
window.addEventListener("blur", () => { for (const id of held.keys()) release(id); });
slider.addEventListener("input", applyVolume);
tracks.forEach((card, index) => {
  card.querySelector("[data-record]").onclick = () => synth.record(index).then(applyVolume).catch(showError);
  card.querySelector("[data-toggle]").onclick = () => synth.toggle(index).catch(showError);
  card.querySelector("[data-clear]").onclick = () => synth.clear(index);
});
render();
