/**
 * Test hook: replace getUserMedia with a looping WAV so the whole pipeline can be exercised
 * deterministically (headless browsers have no real microphone). Enabled with ?fakeMic=/fixtures/x.wav
 */
export function installFakeMic(url: string): void {
  const ctx = new AudioContext();
  navigator.mediaDevices.getUserMedia = async () => {
    const audio = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.loop = true;
    src.connect(dest);
    await ctx.resume();
    src.start();
    return dest.stream;
  };
}
