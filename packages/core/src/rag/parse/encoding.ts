// Text files on Chinese Windows machines are UTF-8, UTF-8 with BOM, GBK or UTF-16, and nothing in the file says which.

/** Decodes bytes; `hint` is a charset named by an HTTP header or a <meta> tag. */
export function decodeText(buf: Uint8Array, hint?: string): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  // UTF-16 without BOM: mostly-ASCII text has a zero in every other byte
  const n = Math.min(buf.length, 4000);
  let even = 0, odd = 0;
  for (let i = 0; i < n; i++) if (buf[i] === 0) { if (i % 2) odd++; else even++; }
  if (n >= 8 && odd > n * 0.2 && even < n * 0.02) return new TextDecoder('utf-16le').decode(buf);
  if (n >= 8 && even > n * 0.2 && odd < n * 0.02) return new TextDecoder('utf-16be').decode(buf);
  // strict UTF-8 first even when a hint says otherwise: GBK text practically never passes as UTF-8, wrong labels are common
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* another encoding */ }
  if (hint && !/^utf-?8$/i.test(hint)) try { return new TextDecoder(hint).decode(buf); } catch { /* unknown label */ }
  const gb = new TextDecoder('gb18030').decode(buf);
  const utf = new TextDecoder('utf-8').decode(buf);
  // a UTF-8 file with a few damaged bytes stays UTF-8; GBK read as UTF-8 is full of replacement characters
  const bad = (s: string) => (s.match(/\ufffd/g)?.length ?? 0) / Math.max(1, s.length);
  return bad(utf) < 0.005 || bad(gb) > bad(utf) ? utf : gb;
}

const ENT: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', hellip: '…', mdash: '—', ndash: '–', copy: '©', reg: '®',
  trade: '™', times: '×', deg: '°', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', rarr: '→', larr: '←', ge: '≥', le: '≤', plusmn: '±', yen: '¥',
};
export const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d?);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
    const cp = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
  });

export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }
/** Small XML reader for Office parts: element names keep their prefix, entities are decoded, nothing external is ever loaded. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(re)) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.children.push({ name: '#text', attrs: {}, children: [], text: m[1] });
    else if (m[2]) { const i = stack.findLastIndex((n) => n.name === m[2]); if (i > 0) stack.length = i; }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '');
      const node: XmlNode = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.children.push({ name: '#text', attrs: {}, children: [], text: decodeEntities(m[6]) });
  }
  return root;
}
export function findAll(n: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of n.children) { if (c.name === name) out.push(c); findAll(c, name, out); }
  return out;
}
export const child = (n: XmlNode | undefined, ...path: string[]): XmlNode | undefined =>
  path.reduce<XmlNode | undefined>((x, p) => x?.children.find((c) => c.name === p), n);
