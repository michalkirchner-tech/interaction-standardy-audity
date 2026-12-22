// Záloha fotek z úložiště Supabase do jednoho ZIP souboru (bez externích knihoven).
import { supabase } from "./supabase.js?v=20261209b";

export const PHOTO_BUCKETS = [
  { id: "audit-photos", folder: "fotky-auditu", name: "fotky z auditů" },
  { id: "asset-photos", folder: "fotky-majetku", name: "fotky majetku" },
];

// všechny soubory v bucketu (prochází i podsložky)
export async function listBucket(bucket, prefix = "") {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`${bucket}: ${error.message}`);
    for (const it of data) {
      const path = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id == null) out.push(...await listBucket(bucket, path));   // složka
      else if (it.name !== ".emptyFolderPlaceholder") out.push({ path, size: it.metadata?.size || 0 });
    }
    if (data.length < 1000) return out;
  }
}

// --- jednoduchý ZIP (bez komprese – fotky jsou už komprimované) ---
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
export function makeZip(files) { // files: [{ name, data: Uint8Array }]
  const enc = new TextEncoder(), parts = [], central = [], { time, date } = dosTime(new Date());
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h.buffer, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(c.buffer, name);
    offset += 30 + name.length + size;
  }
  const cSize = central.reduce((t, p) => t + (p.byteLength ?? p.length), 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cSize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, e.buffer], { type: "application/zip" });
}

// stáhne všechny fotky a uloží ZIP; progress(text)
export async function downloadPhotoBackup(progress) {
  const all = [];
  for (const b of PHOTO_BUCKETS) {
    progress(`Zjišťuji ${b.name}…`);
    (await listBucket(b.id)).forEach(f => all.push({ ...f, bucket: b }));
  }
  if (!all.length) throw new Error("V úložišti nejsou žádné fotky.");
  const files = [], failed = [];
  let done = 0, i = 0;
  const worker = async () => {
    while (i < all.length) {
      const f = all[i++];
      const { data, error } = await supabase.storage.from(f.bucket.id).download(f.path);
      if (error || !data) failed.push(`${f.bucket.folder}/${f.path}`);
      else files.push({ name: `${f.bucket.folder}/${f.path}`, data: new Uint8Array(await data.arrayBuffer()) });
      progress(`Stahuji fotky… ${++done} / ${all.length}`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  files.sort((a, b) => a.name.localeCompare(b.name));
  progress("Balím do ZIP…");
  const blob = makeZip(files);
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = `zaloha_fotek_${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  const counts = Object.fromEntries(PHOTO_BUCKETS.map(b => [b.name, files.filter(f => f.name.startsWith(b.folder + "/")).length]));
  return { count: files.length, bytes: blob.size, failed, counts };
}
