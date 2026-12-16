// FLAC STREAMINFO packs sample rate, channels and bit depth into 32 bits.
export function flacInfo(bytes) {
  if (
    bytes.length < 42 ||
    String.fromCharCode(...bytes.subarray(0, 4)) !== "fLaC" ||
    (bytes[4] & 127) !== 0 ||
    bytes[5] !== 0 ||
    bytes[6] !== 0 ||
    bytes[7] !== 34
  )
    return null;
  const fields = new DataView(bytes.buffer, bytes.byteOffset, 42).getUint32(18);
  const sampleRate = fields >>> 12;
  const bitDepth = ((fields >>> 4) & 31) + 1;
  if (!sampleRate || bitDepth < 4) return null;
  return { sampleRate, bitDepth };
}

// Only issue probes for URLs obtained from the playback provider. Never accept a
// user-supplied URL. Keep signed links in memory for at most 30 seconds.
export function audioProbes(readHeader) {
  const pending = new Map();
  return {
    register(url) {
      const id = crypto.randomUUID();
      if (pending.size >= 64) pending.delete(pending.keys().next().value);
      pending.set(id, url);
      setTimeout(() => pending.delete(id), 30000).unref?.();
      return id;
    },
    async inspect(id) {
      const url = pending.get(id);
      if (!url) return null;
      pending.delete(id);
      try {
        if (readHeader) return flacInfo(await readHeader(url));
        const response = await fetch(url, {
          headers: { Range: "bytes=0-41" },
          signal: AbortSignal.timeout(4500),
          redirect: "error",
        });
        if (!response.ok) {
          await response.body?.cancel();
          return null;
        }
        const header = Buffer.alloc(42);
        let size = 0;
        for await (const chunk of response.body) {
          const count = Math.min(chunk.length, 42 - size);
          header.set(chunk.subarray(0, count), size);
          size += count;
          if (size === 42) return flacInfo(header);
        }
      } catch {
        /* Metadata failure must never interrupt playback. */
      }
      return null;
    },
  };
}
