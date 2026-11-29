/** A WAV file in memory (16-bit PCM, mono): what whisper-server reads from an upload. Never written anywhere. */
export function wavBytes(samples: Int16Array, rate = 16_000): Uint8Array {
  const data = samples.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, samples[i]!, true);
  return out;
}

/** Samples of a 16-bit mono WAV (the test recordings), or of raw s16le bytes when there is no header. */
export function pcmOf(bytes: Uint8Array): Uint8Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return bytes;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') {
      const channels = dv.getUint16(o + 10, true);
      const rate = dv.getUint32(o + 12, true);
      const bits = dv.getUint16(o + 22, true);
      if (channels !== 1 || rate !== 16_000 || bits !== 16) throw new Error(`test recording must be 16 kHz mono 16-bit (is ${rate} Hz, ${channels} ch, ${bits} bit)`);
    }
    if (id === 'data') return bytes.subarray(o + 8, Math.min(bytes.length, o + 8 + size));
    o += 8 + size + (size & 1);
  }
  return new Uint8Array(0);
}
