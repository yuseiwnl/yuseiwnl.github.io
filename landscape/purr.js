export function createPurrBuffer(context) {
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
