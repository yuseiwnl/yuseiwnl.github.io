import { createPurrBuffer } from './purr.js';

// In seconds. The file goes on a little at both ends, as decoders may shift it.
export const seaLoop = [0.25, 106.25];

async function loadSea(context) {
  const response = await fetch(new URL('../assets/ambience.m4a', import.meta.url));
  if (!response.ok) throw new Error('Could not load seaside audio');
  return context.decodeAudioData(await response.arrayBuffer());
}

function loop(context, buffer, [start, end] = [0, buffer.duration]) {
  const source = context.createBufferSource();
  const volume = context.createGain();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = start;
  source.loopEnd = end;
  volume.gain.value = 0;
  source.connect(volume).connect(context.destination);
  source.start();
  return {
    fade(level, duration) {
      volume.gain.setTargetAtTime(level, context.currentTime, duration);
    },
    stop() {
      this.fade(0, 0.025);
      source.stop(context.currentTime + 0.19);
    }
  };
}

export function createSound(button, Context = window.AudioContext, load = loadSea) {
  let context, seaBuffer, sea, purrBuffer, purr;
  let enabled = false,
    visible = false,
    loading = false,
    level = 0;
  button.hidden = !Context;

  function stopPurr() {
    purr?.stop();
    purr = null;
    level = 0;
  }

  function updatePurr(happy) {
    if (!enabled || !visible || !purrBuffer || context.state !== 'running') return;
    const amount = Math.max(0, happy - 0.21);
    if (!amount) {
      if (purr) stopPurr();
      return;
    }
    purr ??= loop(context, purrBuffer);
    if (Math.abs(amount - level) > 0.015) {
      purr.fade(amount * 0.14, 0.16);
      level = amount;
    }
  }

  function sync() {
    if (!enabled || !visible) {
      stopPurr();
      sea?.stop();
      sea = null;
      return;
    }
    // A phone call, for example, can stop the audio while the page is away.
    if (context && context.state !== 'running') context.resume().catch(() => {});
    if (seaBuffer && !sea) {
      sea = loop(context, seaBuffer, seaLoop);
      sea.fade(0.45, 0.45);
    }
  }

  function setVisible(value) {
    visible = value;
    sync();
  }

  function setEnabled(value) {
    enabled = value;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = enabled ? '音をオフにする' : '音をオンにする';
  }

  // No audio device is opened and nothing is downloaded until the first click.
  button.addEventListener('click', async () => {
    setEnabled(!enabled);
    if (!enabled) return sync();
    try {
      context ??= new Context();
      await context.resume();
      if (!enabled) return;
      // Made now, because it would hold up the animation later.
      purrBuffer ??= createPurrBuffer(context);
    } catch {
      setEnabled(false);
      button.title = '音を再生できませんでした';
      return sync();
    }
    if (!seaBuffer && !loading) {
      loading = true;
      try {
        seaBuffer = await load(context);
      } catch (error) {
        // The cat can still purr, and turning the sound on again retries the sea.
        console.warn('Playing without the sea', error);
      } finally {
        loading = false;
      }
    }
    sync();
  });
  return { setVisible, updatePurr, stopPurr };
}
