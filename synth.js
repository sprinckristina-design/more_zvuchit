const voices = [
  { wave: "sine", overtone: 2, shimmer: 0.18, tail: 0.24 },
  { wave: "triangle", overtone: 3, shimmer: 0.29, tail: 0.48 }
];

class Synth {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.period = 4 * 60 / 90;
    this.tracks = voices.map(() => ({ notes: [], playing: false, recording: null }));
    this.held = new Map();
    this.pending = new Set();
    this.lastScheduled = 0;
  }

  async start() {
    if (!this.audio) {
      const Context = window.AudioContext || window.webkitAudioContext;
      this.audio = new Context();
      this.volume = this.audio.createGain();
      this.volume.gain.value = 0.65;
      this.volume.connect(this.audio.destination);
      this.epoch = this.audio.currentTime;
      this.lastScheduled = this.epoch;
      this.timer = setInterval(() => this.tick(), 25);
    }
    if (this.audio.state !== "running") await this.audio.resume();
  }

  tone(track, midi, when, duration, destination) {
    const voice = voices[track];
    const gain = this.audio.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(0.16, when + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.055, when + 0.25);
    gain.connect(destination);
    const oscillators = [1, voice.overtone].map((multiple, index) => {
      const oscillator = this.audio.createOscillator();
      const level = this.audio.createGain();
      oscillator.type = index ? "sine" : voice.wave;
      oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12) * multiple;
      level.gain.value = index ? voice.shimmer : 1;
      oscillator.connect(level).connect(gain);
      oscillator.start(when);
      return oscillator;
    });
    let released = false;
    const stop = (time) => {
      if (released) return;
      released = true;
      const end = time + voice.tail;
      if (time <= when + 0.018) {
        gain.gain.cancelScheduledValues(when);
        gain.gain.setValueAtTime(0.0001, when);
      } else {
        const elapsed = Math.min(1, (time - when - 0.018) / 0.232);
        const value = 0.16 * (0.055 / 0.16) ** elapsed;
        gain.gain.cancelScheduledValues(time);
        gain.gain.setValueAtTime(value, time);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillators.forEach(oscillator => oscillator.stop(end + 0.01));
    };
    oscillators[0].onended = () => gain.disconnect();
    if (duration !== undefined) stop(when + duration);
    return stop;
  }

  async press(id, track, midi) {
    if (this.pending.has(id) || this.held.has(id)) return;
    this.pending.add(id);
    try {
      await this.start();
      if (!this.pending.has(id)) return;
      const now = this.audio.currentTime;
      const take = this.tracks[track].recording;
      const event = { midi, offset: now - (take?.start ?? now), duration: null };
      if (take && now >= take.start && now < take.end) take.notes.push(event);
      this.held.set(id, { now, event, stop: this.tone(track, midi, now, undefined, this.volume) });
    } finally {
      this.pending.delete(id);
    }
  }

  release(id) {
    this.pending.delete(id);
    const note = this.held.get(id);
    if (!note) return;
    const now = this.audio.currentTime;
    note.event.duration = Math.max(0.055, now - note.now);
    note.stop(Math.max(now, note.now + 0.055));
    this.held.delete(id);
  }

  nextCycle(time) {
    return this.epoch + (Math.floor((time - this.epoch) / this.period) + 1) * this.period;
  }

  async record(index) {
    await this.start();
    const track = this.tracks[index];
    if (track.recording) {
      track.recording = null;
      this.onChange();
      return;
    }
    const now = this.audio.currentTime;
    const hasTransport = this.tracks.some(item => item.playing || item.recording);
    if (!hasTransport) {
      this.epoch = now + 0.65;
      this.lastScheduled = now;
    }
    const start = hasTransport ? this.nextCycle(now + 0.06) : this.epoch;
    track.recording = { start, end: start + this.period, notes: [] };
    this.onChange();
  }

  async toggle(index) {
    const track = this.tracks[index];
    if (!track.notes.length) return;
    await this.start();
    track.playing = !track.playing;
    if (!track.playing) this.silence(track);
    this.onChange();
  }

  silence(track) {
    if (!track.output) return;
    track.output.disconnect();
    track.output = null;
  }

  clear(index) {
    const track = this.tracks[index];
    this.silence(track);
    Object.assign(track, { notes: [], playing: false, recording: null });
    this.onChange();
  }

  tick() {
    const now = this.audio.currentTime;
    const upcoming = now + 0.10;
    const from = Math.max(now, this.lastScheduled);
    this.tracks.forEach((track, index) => {
      const take = track.recording;
      let trackFrom = from;
      if (take && now >= take.end) {
        track.recording = null;
        if (take.notes.length) {
          this.silence(track);
          track.notes = take.notes.map(note => ({
            ...note,
            duration: Math.max(0.055, Math.min(note.duration ?? this.period, this.period - note.offset))
          }));
          track.playing = true;
          trackFrom = take.end;
        }
      }
      if (!track.playing) return;
      if (!track.output) {
        track.output = this.audio.createGain();
        track.output.connect(this.volume);
      }
      for (const note of track.notes) {
        const base = this.epoch + note.offset;
        const cycle = Math.max(0, Math.ceil((trackFrom - base) / this.period));
        const when = base + cycle * this.period;
        if (when < upcoming) this.tone(index, note.midi, Math.max(now, when), note.duration, track.output);
      }
    });
    this.lastScheduled = upcoming;
    this.onChange();
  }
}
