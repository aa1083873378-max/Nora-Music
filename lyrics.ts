type Line = { at: number; text: string };
export type Lyrics = {
  lrc?: string;
  yrc?: string;
  trans?: string;
  roma?: string;
  yTrans?: string;
  yRoma?: string;
};
function parse(raw = ""): Line[] {
  const lines: Line[] = [];
  for (const s of raw.split(/\r?\n/)) {
    const y = s.match(/^\[(\d+),\d+\]/);
    if (y) {
      const text = s
        .slice(y[0].length)
        .replace(/\(\d+,\d+,-?\d+\)/g, "")
        .trim();
      if (text) lines.push({ at: +y[1], text });
      continue;
    }
    const text = s.replace(/^(\[\d+:\d+(?:\.\d+)?\])+/, "").trim();
    if (text)
      for (const m of s.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g))
        lines.push({
          at: Math.round((+m[1] * 60 + Number(m[2])) * 1000),
          text,
        });
  }
  return lines.sort((a, b) => a.at - b.at);
}
export function syncLyrics(data: Lyrics) {
  const lrc = parse(data.lrc);
  const lines = lrc.length ? lrc : parse(data.yrc);
  let yrc: Line[] | undefined;

  function pair(plain?: string, timed?: string) {
    const result = new Map<Line, string>();
    const preferred = parse(lrc.length ? plain : timed);
    const extra = preferred.length
      ? preferred
      : parse(lrc.length ? timed : plain);
    if (!extra.length) return result;

    // Legacy caches mixed YRC subtitles into the plain fields. When the
    // lines correspond, map timestamps to their row, including missing verses.
    if (lrc.length && data.yrc && (timed === undefined || !preferred.length)) {
      yrc ??= parse(data.yrc);
      if (yrc.length === lrc.length) {
        const rows = new Map(yrc.map((line, i) => [line.at, lrc[i]]));
        if (
          rows.size === yrc.length &&
          extra.every((sub) => rows.has(sub.at))
        ) {
          for (const sub of extra) result.set(rows.get(sub.at)!, sub.text);
          return result;
        }
      }
    }
    for (const sub of extra) {
      let delta = 700,
        closest;
      for (const line of lines) {
        const distance = Math.abs(line.at - sub.at);
        if (distance < delta) {
          delta = distance;
          closest = line;
        }
        if (line.at > sub.at + delta) break;
      }
      if (closest) result.set(closest, sub.text);
    }
    return result;
  }
  const zh = pair(data.trans, data.yTrans),
    rom = pair(data.roma, data.yRoma);
  return lines.map((l) => ({ ...l, trans: zh.get(l), roma: rom.get(l) }));
}
