// Obrat 104 – vyčtení údajů z PDF faktury (text z PDF, bez odesílání kamkoli)
// Výsledek je jen návrh: uživatel ho vždy zkontroluje ve formuláři před uložením.
const PDFJS = "../assets/vendor/pdfjs/";
let lib = null;
async function pdfjs() {
  if (lib) return lib;
  lib = await import(new URL(PDFJS + "pdf.min.mjs", import.meta.url).href);
  lib.GlobalWorkerOptions.workerSrc = new URL(PDFJS + "pdf.worker.min.mjs", import.meta.url).href;
  return lib;
}

// text PDF poskládaný do řádků; každá položka si pamatuje x-pozici
async function readLines(file) {
  const L = await pdfjs();
  const doc = await L.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const lines = [];
  for (let p = 1; p <= Math.min(doc.numPages, 3); p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const its = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: Math.round(i.transform[5]), w: i.width }));
    its.sort((a, b) => b.y - a.y || a.x - b.x);
    for (const it of its) {
      const ln = lines.find(l => l.p === p && Math.abs(l.y - it.y) <= 2);
      if (ln) ln.items.push(it); else lines.push({ p, y: it.y, items: [it] });
    }
  }
  lines.forEach(l => { l.items.sort((a, b) => a.x - b.x); l.text = l.items.map(i => i.s).join(" ").replace(/\s+/g, " ").trim(); });
  return lines.filter(l => l.text);
}

const NUM = /(-?\d{1,3}(?:[  .]\d{3})*(?:,\d{1,2})|-?\d+(?:,\d{1,2}))/;
const num = s => Number(String(s).replace(/[  .]/g, "").replace(",", "."));
const DATE = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/;
const MINE = /interaction/i;

export async function parseInvoice(file) {
  const lines = await readLines(file);
  const all = lines.map(l => l.text).join("\n");
  if (all.replace(/\s/g, "").length < 40) return { error: "V PDF není čitelný text (pravděpodobně sken). Údaje zadej ručně." };
  const r = { raw: all, found: [] };
  const find = (re, i = 1) => { const m = all.match(re); return m ? m[i] : null; };

  // číslo faktury
  r.invoice_no = find(/(?:faktura|daňový doklad)[^\n]{0,30}?(?:č(?:íslo)?\.?|number)\s*[:.]?\s*([A-Z0-9][A-Z0-9\/\-]{3,})/i)
    || find(/(?:číslo faktury|číslo dokladu|doklad č\.?)\s*[:.]?\s*([A-Z0-9][A-Z0-9\/\-]{3,})/i)
    || find(/variabilní symbol\s*[:.]?\s*(\d{4,})/i);

  // data
  const dateAfter = re => { const m = all.match(new RegExp(re.source + "[^\\n\\d]{0,40}" + DATE.source, "i")); return m ? new Date(+m[m.length - 1], +m[m.length - 2] - 1, +m[m.length - 3]) : null; };
  r.duzp = dateAfter(/(?:DUZP|zdaniteln\S* plnění|datum plnění|datum uskutečnění)/);
  r.issued = dateAfter(/(?:datum vystavení|vystaveno|datum vyst)/);
  // termín školení v popisu (např. „dne 12.3.2026“, „termín 3.–4. 6. 2026“)
  const tm = all.match(/(?:termín\w*|dne|konan\w*|ve dnech)\s*[:.]?\s*(\d{1,2}\.\s?(?:\d{1,2}\.)?\s?[–-]?\s?\d{1,2}\.\s?\d{1,2}\.\s?\d{4}|\d{1,2}\.\s?\d{1,2}\.\s?\d{4})/i);
  r.term = tm ? tm[1].replace(/\s+/g, " ") : null;
  const termDate = r.term ? (() => { const m = r.term.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})\s*$/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; })() : null;
  const when = termDate || r.duzp || r.issued;
  if (when) { r.year = when.getFullYear(); r.month = when.getMonth() + 1; }

  // odběratel: text pod nadpisem „Odběratel“ ve stejném sloupci
  const oi = lines.findIndex(l => /odběratel|příjemce|zákazník/i.test(l.text) && !/dodavatel.*odběratel.*:/i.test(""));
  if (oi >= 0) {
    const lab = lines[oi].items.find(i => /odběratel|příjemce|zákazník/i.test(i.s));
    const x0 = lab.x - 15;
    const dod = lines[oi].items.find(i => /dodavatel/i.test(i.s));
    const xMax = dod && dod.x > lab.x ? dod.x - 5 : Infinity;
    const after = lab.s.replace(/^.*?(odběratel|příjemce|zákazník)\s*[:.]?/i, "").trim();
    const cands = [];
    if (after.length > 2) cands.push(after);
    for (let k = oi + 1; k < Math.min(lines.length, oi + 10); k++) {
      const t = lines[k].items.filter(i => i.x >= x0 && i.x < xMax).map(i => i.s).join(" ").replace(/\s+/g, " ").trim();
      if (t) cands.push(t);
    }
    r.customer = cands.find(t => !/^(IČ|DIČ|IČO|tel|e-?mail|sídlo|adresa|č\.\s?ú|bank|odběratel|konečný|příjemce)/i.test(t) && !MINE.test(t) && /[A-Za-zÁ-ž]{2}/.test(t) && !/^\d/.test(t)) || null;
    const ic = cands.join(" ").match(/IČO?\s*[:.]?\s*(\d{8})/);
    r.ic = ic ? ic[1] : null;
  }

  // částka bez DPH
  const amtAfter = re => { const m = all.match(new RegExp(re.source + "[^\\n\\d]{0,40}" + NUM.source, "i")); return m ? num(m[m.length - 1]) : null; };
  r.amount = amtAfter(/(?:celkem bez DPH|cena bez DPH celkem|celková cena bez DPH|základ daně celkem|celkem základ|základ DPH)/);
  if (r.amount == null) {
    const vat = lines.find(l => /21\s?%/.test(l.text) && (l.text.match(new RegExp(NUM.source, "g")) || []).length >= 3);
    if (vat) { const ns = vat.text.replace(/21\s?%/, "").match(new RegExp(NUM.source, "g")); r.amount = num(ns[0]); r.found.push("částka ze řádku DPH 21 %"); }
  }
  if (r.amount == null) {
    const tot = amtAfter(/(?:celkem k úhradě|k úhradě|celkem s DPH|celková částka)/);
    if (tot != null) { r.amount = Math.round(tot / 1.21 * 100) / 100; r.found.push("částka bez DPH dopočtená z celkové částky (÷ 1,21) – zkontroluj"); }
  }

  // školení / popis: kód kurzu nebo řádek se slovem školení
  const code = all.match(/\b([TKRMA]|DK)\s?-\s?\d{1,2}\b/);
  const sk = lines.find(l => /školení|kurz|rekvalifikac|audit|poradenství|pronájem/i.test(l.text) && !/^(dodavatel|odběratel)/i.test(l.text));
  const strip = t => t.replace(/\s+\d[\d\s\u00a0.,]*(Kč|CZK)?\s*$/i, "").trim();
  r.course = code ? code[0].replace(/\s/g, "") : sk ? strip(sk.text).slice(0, 80) : null;
  r.descr = sk ? strip(sk.text).slice(0, 160) : null;

  // služba
  if (/audit/i.test(all)) {
    r.service = "audit";
    r.client = /arval/i.test(all) ? "Arval" : /stellantis|peugeot|citro|opel/i.test(all) ? "Stellantis" : /mitsubishi|m motors/i.test(all) ? "Mitsubishi" : "Jiný";
    // u auditu je odběratelem často importér – dealer bývá v popisu („Audit … – Auto XY“)
    const dl = r.descr && r.descr.match(/audit[^–\-]*[–\-]\s*(.+)$/i);
    if (dl) { r.invoiced = r.customer; r.customer = dl[1].trim(); r.course = null; r.found.push(`jako zákazníka jsem vzal auditovaného dealera z popisu; fakturováno na: ${r.invoiced || "?"}`); }
  } else r.service = /libu[sš]/i.test(all) ? "libus" : "vps";
  return r;
}
