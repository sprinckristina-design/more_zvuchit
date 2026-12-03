const voices = [
  { wave: "sine", overtone: 2, shimmer: 0.18, tail: 0.24, cutoff: 1250, echo: 0.15, wet: 0.18, pan: -0.5 },
  { wave: "triangle", overtone: 3, shimmer: 0.29, tail: 0.48, cutoff: 3800, echo: 0.31, wet: 0.26, pan: 0.5 }
];

class Synth {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.level = 0.65;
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
      this.volume.gain.value = this.level;
      this.volume.connect(this.audio.destination);
      this.channels = voices.map(voice => this.createChannel(voice));
      this.epoch = this.audio.currentTime;
      this.lastScheduled = this.epoch;
      this.timer = setInterval(() => this.tick(), 25);
    }
    if (this.audio.state !== "running") await this.audio.resume();
  }

  setLevel(level) {
    this.level = level;
    this.volume?.gain.setTargetAtTime(level, this.audio.currentTime, 0.02);
  }

  createChannel(voice) {
    const filter = this.audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = voice.cutoff;
    const echo = this.audio.createDelay(1);
    echo.delayTime.value = voice.echo;
    const wet = this.audio.createGain();
    wet.gain.value = voice.wet;
    const pan = this.audio.createStereoPanner();
    pan.pan.value = voice.pan;
    filter.connect(pan);
    filter.connect(echo).connect(wet).connect(pan);
    pan.connect(this.volume);
    return filter;
  }

  vary(index) {
    const track = this.tracks[index];
    if (!track.playing || !track.notes.length || track.recording || track.variation) return;
    if (!track.original) track.original = track.notes;
    const step = this.period / 8;
    const shifted = track.original.map(note => ({
      ...note,
      offset: (note.offset + step) % this.period
    }));
    track.variation = {
      at: this.nextCycle(this.audio.currentTime + 0.10),
      notes: track.varied ? track.original : shifted,
      active: !track.varied
    };
    this.onChange();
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
      this.held.set(id, { now, event, stop: this.tone(track, midi, now, undefined, this.channels[track]) });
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
    if (!track.playing) {
      track.variation = null;
      this.silence(track);
    }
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
    Object.assign(track, { notes: [], playing: false, recording: null, variation: null, original: null, varied: false });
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
          Object.assign(track, { playing: true, variation: null, original: null, varied: false });
          trackFrom = take.end;
        }
      }
      if (!track.playing) return;
      const change = track.variation;
      if (change && change.at < upcoming) {
        this.schedule(track, index, trackFrom, change.at, now);
        track.notes = change.notes;
        track.varied = change.active;
        track.variation = null;
        trackFrom = Math.max(trackFrom, change.at);
      }
      this.schedule(track, index, trackFrom, upcoming, now);
    });
    this.lastScheduled = upcoming;
    this.onChange();
  }

  schedule(track, index, trackFrom, upcoming, now) {
    if (trackFrom >= upcoming) return;
    if (!track.output) {
      track.output = this.audio.createGain();
      track.output.connect(this.channels[index]);
    }
    for (const note of track.notes) {
      const base = this.epoch + note.offset;
      const cycle = Math.max(0, Math.ceil((trackFrom - base) / this.period));
      const when = base + cycle * this.period;
      if (when < upcoming) this.tone(index, note.midi, Math.max(now, when), note.duration, track.output);
    }
  }
}

export { Synth };
