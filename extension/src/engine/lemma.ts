const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

function isConsonant(ch: string): boolean {
  return /[a-z]/.test(ch) && !VOWELS.has(ch);
}

/** 词形还原：morph-map 查表 + 规则回退（-s/-es/-ies/-ed/-ing/-ly/-er/-est、双写、y→i） */
export function lemmatize(raw: string, morph: Record<string, string>): string {
  let w = raw.toLowerCase().replace(/[\u2019]/g, "'");
  if (w.endsWith("'s")) w = w.slice(0, -2);
  else if (w.endsWith("s'")) w = w.slice(0, -1);
  if (morph[w]) return morph[w];
  if (w.length <= 3) return w;

  // -ies → y (studies → study) 但 ties → tie 交给后续
  if (w.endsWith('ies') && w.length > 4) {
    const cand = w.slice(0, -3) + 'y';
    if (morph[cand]) return morph[cand];
    return cand;
  }
  // -es (s/x/z/ch/sh + es) / -s
  if (w.endsWith('es') && w.length > 4) {
    const stem = w.slice(0, -2);
    const base = w.slice(0, -1);
    if (/(s|x|z|ch|sh)$/.test(stem)) return morph[stem] ?? stem;
    if (morph[base]) return morph[base];
    return morph[stem] ?? base;
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) {
    const base = w.slice(0, -1);
    if (morph[base]) return morph[base];
    return base;
  }
  // -ied → y
  if (w.endsWith('ied') && w.length > 4) {
    const cand = w.slice(0, -3) + 'y';
    return morph[cand] ?? cand;
  }
  // -ed
  if (w.endsWith('ed') && w.length > 4) {
    let stem = w.slice(0, -2);
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2] && isConsonant(stem[stem.length - 1]) && !'lsz'.includes(stem[stem.length - 1])) {
      stem = stem.slice(0, -1); // stopped → stop
    }
    if (morph[stem]) return morph[stem];
    if (morph[stem + 'e']) return morph[stem + 'e'];
    // 尝试补 e：创建 create→creat? 不常见；用规则优先 stem
    return stem;
  }
  // -ing
  if (w.endsWith('ing') && w.length > 5) {
    let stem = w.slice(0, -3);
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2] && isConsonant(stem[stem.length - 1]) && !'lsz'.includes(stem[stem.length - 1])) {
      stem = stem.slice(0, -1); // running → run
    }
    if (morph[stem]) return morph[stem];
    if (morph[stem + 'e']) return morph[stem + 'e'];
    return stem;
  }
  // -ly / -er / -est（保守）
  if (w.endsWith('ily') && w.length > 5) return (morph[w.slice(0, -3) + 'y']) ?? (w.slice(0, -3) + 'y');
  if (w.endsWith('ly') && w.length > 5) {
    const stem = w.slice(0, -2);
    return morph[stem] ?? stem;
  }
  if (w.endsWith('est') && w.length > 6) {
    const stem = w.slice(0, -3);
    return morph[stem] ?? stem;
  }
  if (w.endsWith('er') && w.length > 5) {
    const stem = w.slice(0, -2);
    if (morph[stem]) return morph[stem];
    if (morph[stem + 'e']) return morph[stem + 'e'];
    return stem;
  }
  if (w.endsWith('ly')) {
    const stem = w.slice(0, -2);
    return morph[stem] ?? w;
  }
  return w;
}