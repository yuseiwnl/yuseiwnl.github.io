// No audio device is opened until the sound button is used.
export function createPurr(button, Context = window.AudioContext) {
  let context,
    source,
    volume,
    buffer,
    enabled = false,
    level = 0;
  const supported = !!Context;
  function stop() {
    if (!source) return;
    const now = context.currentTime;
    volume.gain.setTargetAtTime(0, now, 0.025);
    source.stop(now + 0.19);
    source = null;
    level = 0;
  }
  function update(happy) {
    if (!enabled || !buffer || context.state !== 'running') return;
    const amount = Math.max(0, happy - 0.21);
    if (!amount && !source) return;
    if (!amount) {
      stop();
      return;
    }
    if (!source) {
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      volume = context.createGain();
      volume.gain.value = 0;
      source.connect(volume).connect(context.destination);
      source.start();
    }
    if (Math.abs(amount - level) > 0.015) {
      volume.gain.setTargetAtTime(amount * 0.14, context.currentTime, 0.16);
      level = amount;
    }
  }
  button.addEventListener('click', async () => {
    enabled = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = enabled ? '喉を鳴らす音をオフにする' : '喉を鳴らす音をオンにする';
    if (!enabled) {
      stop();
      return;
    }
    try {
      context ??= new Context();
      await context.resume();
      buffer ??= voice(context);
    } catch {
      enabled = false;
      button.setAttribute('aria-pressed', 'false');
      button.title = '音を再生できませんでした';
    }
  });
  return { supported, update, stop };
}

function voice(context) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, rate * 6, rate);
  const wave = buffer.getChannelData(0);
  // The filters follow the sample rate, so the purr sounds the same everywhere.
  const low = 1 - Math.exp((-2 * Math.PI * 340) / rate);
  const high = 1 - Math.exp((-2 * Math.PI * 960) / rate);
  let noise = 0,
    air = 0,
    flutter = 0;
  for (let i = 0; i < wave.length; i++) {
    const a = (2 * Math.PI * i) / wave.length;
    const breath = Math.sin(2 * a + 0.19 * Math.sin(3 * a));
    const phase = 149 * a - 4.8 * Math.cos(2 * a) + 0.47 * Math.sin(a * 7) + 0.18 * Math.sin(a * 17);
    const pulse = (0.5 + 0.5 * Math.cos(phase)) ** 3;
    noise += high * (2 * Math.random() - 1 - noise);
    air += low * (noise - air);
    flutter += 0.025 * low * (air - flutter);
    const p = phase + 1.7 * flutter;
    const hum =
      0.29 * Math.sin(2 * p) +
      0.24 * Math.sin(3 * p + 0.25) +
      0.14 * Math.sin(4 * p) +
      0.064 * Math.sin(5 * p);
    const throat = hum * (1 + flutter * 2) + air * (0.29 + 1.76 * pulse) + (noise - air) * 0.12;
    const envelope = 0.16 + 0.69 * Math.abs(breath) ** 0.74 + 0.084 * breath;
    wave[i] = envelope * throat * Math.min(1, i / (rate * 0.025), (wave.length - 1 - i) / (rate * 0.025));
  }
  return buffer;
}
