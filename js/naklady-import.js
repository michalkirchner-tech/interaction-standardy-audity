// Import spotřeby z xlsx od účtárny (kontingenční tabulka: Středisko Kód | Kód lokace | Číslo dokladu | Akce Kód | Částka nákladů).
// Výdejky se stejným číslem z více lokací se sloučí, majetek se přeskočí, už uložené výdejky se přeskočí.
import { supabase } from "./supabase.js?v=20261209b";
import { readFirstSheet } from "./xlsx-read.js?v=20261123b";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const kc2 = v => Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const txt = v => String(v ?? "").trim();
const r2 = v => Math.round(v * 100) / 100;

// Rozebere řádky listu na výdejky. Vrací { docs, majetek, otherCenter, total }
export function parseSpotreba(rows) {
  const hi = rows.findIndex(r => r.some(v => /číslo\s*dokladu/i.test(txt(v))));
  if (hi < 0) throw new Error("v souboru jsem nenašel sloupec „Číslo dokladu“.");
  const H = rows[hi].map(txt), find = re => H.findIndex(h => re.test(h));
  const cDoc = find(/číslo\s*dokladu/i), cLoc = find(/lokace/i), cAkce = find(/akce/i), cAmt = find(/částka/i), cSt = find(/středisko|tředisko/i);
  if (cAmt < 0) throw new Error("v souboru jsem nenašel sloupec s částkou.");
  let loc = "", st = "";
  const map = new Map(), majetek = [], otherCenter = [];
  let total = 0;
  for (const r of rows.slice(hi + 1)) {
    const l = cLoc >= 0 ? txt(r[cLoc]) : "", s = cSt >= 0 ? txt(r[cSt]) : "";
    if (l && !/celkem/i.test(l)) loc = l;
    if (s && !/celkem/i.test(s)) st = s;
    const doc = txt(r[cDoc]), amt = r[cAmt];
    if (!doc || typeof amt !== "number") continue;
    const val = -amt; // účtárna vede náklady se znaménkem mínus
    const rowText = r.map(txt).join(" ");
    if (/majetek/i.test(rowText)) { majetek.push({ doc, amount: val, text: r.map(txt).filter((v, k) => v && k !== cDoc && k !== cAmt && k !== cLoc && k !== cSt).join(" ") }); continue; }
    if (st && st !== "104") { otherCenter.push({ doc, amount: val, st }); continue; }
    total += val;
    const x = map.get(doc) || { doc, amount: 0, akce: "", parts: [] };
    x.amount += val; x.parts.push([loc, val]);
    const a = cAkce >= 0 ? txt(r[cAkce]) : "";
    if (a && !x.akce) x.akce = /^rekval/i.test(a) ? "Rekvalifikace" : a;
    map.set(doc, x);
  }
  const docs = [...map.values()].map(x => ({
    ...x, amount: r2(x.amount),
    note: "import z účtárny (" + (x.parts.length > 1 ? x.parts.map(([l, v]) => `lokace ${l}: ${kc2(r2(v))}`).join(" · ") : `lokace ${x.parts[0][0] || "?"}`) + ")",
    category: x.akce ? "skoleni" : "ostatni",
  }));
  return { docs, majetek, otherCenter, total: r2(total) };
}

// Otevře import v daném boxu. items = už uložené náklady, cats = skupiny, onDone(nové záznamy, rok)
export function openImport(box, items, cats, defYear, onDone) {
  const now = new Date();
  const pm = now.getMonth() === 0 ? 12 : now.getMonth(), py = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  box.innerHTML = `<div class="ob-form nk-imp"><h3>Import spotřeby z účtárny (xlsx)</h3>
    <p class="muted" style="margin:0 0 10px">Vyber soubor od účtárny. Majetek se vynechá, výdejky už uložené v aplikaci se přeskočí. Před uložením uvidíš náhled.</p>
    <div class="ob-grid">
      <label>Soubor (.xlsx)<input type="file" id="niFile" accept=".xlsx"></label>
      <label>Měsíc spotřeby<select id="niMonth">${MONTHS.map((m, k) => `<option value="${k + 1}"${k + 1 === pm ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Rok<input id="niYear" type="number" value="${py}"></label>
    </div>
    <div class="ob-msg" id="niMsg"></div><div id="niPrev"></div>
    <button type="button" class="btn-logout" id="niCancel">Zavřít</button></div>`;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  const $ = id => document.getElementById(id);
  $("niCancel").onclick = () => box.innerHTML = "";
  let res = null;
  $("niFile").onchange = async e => {
    const f = e.target.files[0]; $("niPrev").innerHTML = ""; $("niMsg").textContent = ""; res = null;
    if (!f) return;
    if (/\.xls$/i.test(f.name)) { $("niMsg").textContent = "Starý formát .xls neumím přečíst – otevři ho v Excelu a ulož jako .xlsx."; return; }
    try { res = parseSpotreba(await readFirstSheet(f)); } catch (err) { $("niMsg").textContent = "Soubor se nepodařilo načíst: " + err.message; return; }
    if (!res.docs.length && !res.majetek.length) { $("niMsg").textContent = "V souboru jsem nenašel žádné výdejky."; return; }
    preview();
  };
  function preview() {
    const known = new Set(items.map(i => i.doc_no).filter(Boolean));
    const fresh = res.docs.filter(d => !known.has(d.doc)), dup = res.docs.filter(d => known.has(d.doc));
    const sumF = r2(fresh.reduce((t, d) => t + d.amount, 0));
    $("niPrev").innerHTML = `
      <div class="nk-imp-sum">
        <span><b>${fresh.length}</b> nových výdejek · <b>${kc2(sumF)} Kč</b></span>
        ${dup.length ? `<span>${dup.length} už uložených – přeskočí se</span>` : ""}
        ${res.majetek.length ? `<span>${res.majetek.length}× majetek – vynechá se (${kc2(res.majetek.reduce((t, d) => t + d.amount, 0))} Kč)</span>` : ""}
        ${res.otherCenter.length ? `<span>${res.otherCenter.length}× jiné středisko – vynechá se</span>` : ""}
        <span>Součet za středisko 104 bez majetku v souboru: ${kc2(res.total)} Kč</span>
      </div>
      ${fresh.length ? `<div class="ob-tablewrap"><table class="ob-table"><thead><tr><th>Číslo výdejky</th><th>Název akce</th><th>Skupina</th><th>Poznámka</th><th class="num">Částka</th></tr></thead><tbody>
        ${fresh.map((d, k) => `<tr><td>${esc(d.doc)}</td><td>${esc(d.akce || "")}${d.akce ? "" : `<span class="muted">doplníš v editaci</span>`}</td>
          <td><select data-ni="${k}">${cats.map(c => `<option value="${c.id}"${c.id === d.category ? " selected" : ""}>${c.name}</option>`).join("")}</select></td>
          <td><small>${esc(d.note)}</small></td><td class="num">${kc2(d.amount)}</td></tr>`).join("")}
      </tbody></table></div>` : ""}
      ${dup.length ? `<details style="margin:8px 0"><summary>Už uložené výdejky (${dup.length})</summary><small>${dup.map(d => esc(d.doc) + " – " + kc2(d.amount) + " Kč").join("<br>")}</small></details>` : ""}
      ${res.majetek.length ? `<details style="margin:8px 0"><summary>Vynechaný majetek (${res.majetek.length})</summary><small>${res.majetek.map(d => esc(d.doc) + " – " + esc(d.text) + " – " + kc2(d.amount) + " Kč").join("<br>")}</small></details>` : ""}
      ${fresh.length ? `<button type="button" class="btn-save" id="niSave">Uložit ${fresh.length} výdejek</button>` : `<p class="muted">Není co uložit – všechny výdejky už v aplikaci jsou.</p>`}`;
    document.querySelectorAll("[data-ni]").forEach(s => s.onchange = () => fresh[+s.dataset.ni].category = s.value);
    if (!fresh.length) return;
    $("niSave").onclick = async () => {
      const y = +$("niYear").value, m = +$("niMonth").value;
      if (!y || y < 2000) { $("niMsg").textContent = "Zadej rok."; return; }
      if (!confirm(`Uložit ${fresh.length} výdejek za ${MONTHS[m - 1]} ${y} v celkové částce ${kc2(sumF)} Kč?`)) return;
      $("niSave").disabled = true;
      const now = new Date().toISOString();
      const recs = fresh.map(d => ({ year: y, month: m, category: d.category, customer: null, action: d.akce || null, doc_no: d.doc, amount: d.amount, note: d.note, kind: "vydejka", paid: false, other_center: null, updated_at: now }));
      const { data, error } = await supabase.from("cost_items").insert(recs).select();
      if (error) { $("niMsg").textContent = "Uložení se nepovedlo: " + error.message; $("niSave").disabled = false; return; }
      box.innerHTML = "";
      onDone(data, y);
      alert(`Uloženo ${data.length} výdejek za ${MONTHS[m - 1]} ${y} (${kc2(sumF)} Kč).`);
    };
  }
}

// ---------- Položky zboží (jednotlivé řádky výdejek) ----------
const num = v => typeof v === "number" ? v : (v == null || v === "" ? null : Number(String(v).replace(/\s/g, "").replace(",", ".")));
const dateOf = v => {
  if (typeof v === "number") { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
  const s = txt(v), m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
};
export function parseLines(rows) {
  const hi = rows.findIndex(r => r.some(v => /^číslo\s*dokladu$/i.test(txt(v))) && r.some(v => /popis\s*zboží/i.test(txt(v))));
  if (hi < 0) throw new Error("v souboru jsem nenašel sloupce „Číslo dokladu“ a „Popis zboží“ – je to export Položky zboží?");
  const H = rows[hi].map(txt), c = re => H.findIndex(h => re.test(h));
  const C = { date: c(/zúčtovací\s*datum/i), doc: c(/^číslo\s*dokladu$/i), item: c(/^číslo\s*zboží$/i), name: c(/^popis\s*zboží$/i),
    qty: c(/^množství$/i), unit: c(/základní\s*měrná/i), amt: c(/^částka\s*nákladů\s*\(skutečná\)$/i), loc: c(/^kód\s*lokace$/i),
    locName: c(/^název\s*lokace$/i), akce: c(/^akce\s*kód$/i), entry: c(/^číslo\s*položky$/i), st: c(/^středisko\s*kód$/i) };
  if (C.amt < 0 || C.entry < 0) throw new Error("chybí sloupec „Částka nákladů (skutečná)“ nebo „Číslo položky“.");
  const lines = [];
  for (const r of rows.slice(hi + 1)) {
    const doc = txt(r[C.doc]), entry = num(r[C.entry]);
    if (!doc || !entry) continue;
    if (C.st >= 0 && txt(r[C.st]) && txt(r[C.st]) !== "104") continue;
    const q = C.qty >= 0 ? num(r[C.qty]) : null;
    lines.push({ entry_no: entry, doc_no: doc, posted_on: C.date >= 0 ? dateOf(r[C.date]) : null, item_no: C.item >= 0 ? txt(r[C.item]) || null : null,
      name: C.name >= 0 ? txt(r[C.name]).replace(/\u00a0/g, " ") || null : null, qty: q == null ? null : -q, unit: C.unit >= 0 ? txt(r[C.unit]) || null : null,
      amount: r2(-(num(r[C.amt]) || 0)), location: C.loc >= 0 ? txt(r[C.loc]) || null : null, location_name: C.locName >= 0 ? txt(r[C.locName]) || null : null,
      akce: C.akce >= 0 ? txt(r[C.akce]) || null : null });
  }
  return lines;
}

export function openLinesImport(box, items, onDone) {
  box.innerHTML = `<div class="ob-form nk-imp"><h3>Import položek zboží (xlsx)</h3>
    <p class="muted" style="margin:0 0 10px">Soubor „Položky zboží“ z účetního systému. Položky se přiřadí k výdejkám, které už jsou v Nákladech, podle čísla výdejky. Položky, které už jsou nahrané, se přeskočí.</p>
    <div class="ob-grid"><label>Soubor (.xlsx)<input type="file" id="nlFile" accept=".xlsx"></label></div>
    <div class="ob-msg" id="nlMsg"></div><div id="nlPrev"></div>
    <button type="button" class="btn-logout" id="nlCancel">Zavřít</button></div>`;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  const $ = id => document.getElementById(id);
  $("nlCancel").onclick = () => box.innerHTML = "";
  $("nlFile").onchange = async e => {
    const f = e.target.files[0]; $("nlPrev").innerHTML = ""; $("nlMsg").textContent = "";
    if (!f) return;
    if (/\.xls$/i.test(f.name)) { $("nlMsg").textContent = "Starý formát .xls neumím přečíst – otevři ho v Excelu a ulož jako .xlsx."; return; }
    let lines;
    try { lines = parseLines(await readFirstSheet(f)); } catch (err) { $("nlMsg").textContent = "Soubor se nepodařilo načíst: " + err.message; return; }
    if (!lines.length) { $("nlMsg").textContent = "V souboru jsem nenašel žádné položky."; return; }
    $("nlMsg").textContent = "Kontroluji, co už je nahrané…";
    const have = new Set();
    for (let k = 0; k < lines.length; k += 300) {
      const { data, error } = await supabase.from("cost_lines").select("entry_no").in("entry_no", lines.slice(k, k + 300).map(l => l.entry_no));
      if (error) { $("nlMsg").textContent = "Chyba: " + error.message; return; }
      data.forEach(d => have.add(Number(d.entry_no)));
    }
    $("nlMsg").textContent = "";
    const byDoc = new Map();
    lines.forEach(l => { const g = byDoc.get(l.doc_no) || { doc: l.doc_no, lines: [], sum: 0 }; g.lines.push(l); g.sum += l.amount; byDoc.set(l.doc_no, g); });
    const docs = [...byDoc.values()].map(g => {
      const its = items.filter(i => i.doc_no === g.doc), vyd = r2(its.reduce((t, i) => t + Number(i.amount || 0), 0));
      return { ...g, sum: r2(g.sum), known: its.length > 0, vyd, fresh: g.lines.filter(l => !have.has(l.entry_no)) };
    }).sort((a, b) => a.doc.localeCompare(b.doc));
    const ok = docs.filter(d => d.known), miss = docs.filter(d => !d.known);
    const toSave = ok.flatMap(d => d.fresh);
    $("nlPrev").innerHTML = `
      <div class="nk-imp-sum"><span><b>${lines.length}</b> položek v souboru · ${docs.length} výdejek</span>
        <span><b>${toSave.length}</b> nových položek k uložení</span>
        ${lines.length - toSave.length - miss.reduce((t, d) => t + d.lines.length, 0) > 0 ? `<span>${lines.length - toSave.length - miss.reduce((t, d) => t + d.lines.length, 0)} už nahraných – přeskočí se</span>` : ""}
        ${miss.length ? `<span>${miss.length} ${miss.length === 1 ? "výdejka není" : miss.length < 5 ? "výdejky nejsou" : "výdejek není"} v Nákladech – přeskočí se</span>` : ""}</div>
      <div class="ob-tablewrap"><table class="ob-table"><thead><tr><th>Číslo výdejky</th><th class="num">Položek</th><th class="num">Součet položek</th><th class="num">Výdejka v Nákladech</th><th>Kontrola</th></tr></thead><tbody>
      ${docs.map(d => `<tr><td>${esc(d.doc)}</td><td class="num">${d.lines.length}${d.fresh.length < d.lines.length ? ` <small class="muted">(${d.lines.length - d.fresh.length} už nahraných)</small>` : ""}</td><td class="num">${kc2(d.sum)}</td>
        <td class="num">${d.known ? kc2(d.vyd) : "–"}</td>
        <td>${!d.known ? `<span class="muted">není v Nákladech (např. majetek) – přeskočí se</span>` : Math.abs(d.sum - d.vyd) < 0.05 ? `<b class="ob-ok">✓ sedí</b>` : `<b class="ob-bad">rozdíl ${kc2(r2(d.sum - d.vyd))} Kč</b>`}</td></tr>`).join("")}
      </tbody></table></div>
      ${toSave.length ? `<button type="button" class="btn-save" id="nlSave">Uložit ${toSave.length} položek</button>` : `<p class="muted">Není co uložit.</p>`}`;
    if (!toSave.length) return;
    $("nlSave").onclick = async () => {
      $("nlSave").disabled = true;
      for (let k = 0; k < toSave.length; k += 500) {
        const { error } = await supabase.from("cost_lines").upsert(toSave.slice(k, k + 500), { onConflict: "entry_no", ignoreDuplicates: true });
        if (error) { $("nlMsg").textContent = "Uložení se nepovedlo: " + error.message; $("nlSave").disabled = false; return; }
      }
      box.innerHTML = "";
      onDone();
      alert(`Uloženo ${toSave.length} položek k ${ok.filter(d => d.fresh.length).length} výdejkám.`);
    };
  };
}

// Náhled položek jedné výdejky (okno přes stránku)
export async function showLines(i) {
  const ov = document.createElement("div");
  ov.className = "nl-ov";
  ov.innerHTML = `<div class="nl-box"><button type="button" class="nl-x" title="Zavřít">✕</button><h3>Výdejka ${esc(i.doc_no)}</h3><div class="empty">Načítám…</div></div>`;
  document.body.appendChild(ov);
  const close = () => { ov.remove(); document.removeEventListener("keydown", esck); };
  const esck = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", esck);
  ov.onclick = e => { if (e.target === ov || e.target.closest(".nl-x")) close(); };
  const { data, error } = await supabase.from("cost_lines").select("*").eq("doc_no", i.doc_no).order("entry_no");
  const body = ov.querySelector(".empty");
  if (error) { body.textContent = "Chyba načtení: " + error.message; return; }
  if (!data.length) { body.textContent = "K této výdejce nejsou nahrané položky."; return; }
  const sum = r2(data.reduce((t, l) => t + Number(l.amount), 0)), diff = r2(sum - Number(i.amount || 0));
  const qf = v => v == null ? "" : Number(v).toLocaleString("cs-CZ", { maximumFractionDigits: 3 });
  const dates = [...new Set(data.map(l => l.posted_on).filter(Boolean))].sort().map(d => d.split("-").reverse().map(Number).join(". "));
  const locs = [...new Set(data.map(l => l.location ? `${l.location}${l.location_name ? " – " + l.location_name : ""}` : "").filter(Boolean))];
  body.outerHTML = `<p class="muted nl-meta">${[i.action || i.customer, dates.join(", "), locs.length ? "lokace " + locs.join(", ") : ""].filter(Boolean).map(esc).join(" · ")}</p>
    <div class="ob-tablewrap"><table class="ob-table"><thead><tr><th>Číslo zboží</th><th>Popis zboží</th><th class="num">Množství</th><th>MJ</th><th class="num">Částka</th></tr></thead><tbody>
    ${data.map(l => `<tr><td>${esc(l.item_no || "")}</td><td>${esc(l.name || "")}</td><td class="num">${qf(l.qty)}</td><td>${esc(l.unit || "")}</td><td class="num">${kc2(l.amount)}</td></tr>`).join("")}
    </tbody><tfoot><tr><td colspan="4"><b>Celkem (${data.length} položek)</b></td><td class="num"><b>${kc2(sum)}</b></td></tr></tfoot></table></div>
    ${Math.abs(diff) >= 0.05 ? `<p class="ob-bad">Součet položek se liší od částky výdejky (${kc2(i.amount)} Kč) o ${kc2(diff)} Kč.</p>` : ""}`;
}
