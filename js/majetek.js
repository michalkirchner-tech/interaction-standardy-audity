// Majetek – evidence svěřených předmětů po sekcích: inv. číslo, popis, výrobní číslo, umístění (lze upravit) a fotka
import { supabase } from "./supabase.js?v=20261209b";
import { openDisposalForm, disposalsHtml, proposalsHtml, printDisposal, approveProposal, cancelProposal, restoreItems } from "./majetek-vyrazeni.js?v=20261211d";

const BUCKET = "asset-photos";
const MAX_SIDE = 1200, QUALITY = 0.6, THUMB = 96, THUMB_Q = 0.55;
export const SECTIONS = [
  { id: "kirchner", name: "Majetek Michal Kirchner", icon: "👤" },
  { id: "trachta", name: "Majetek Karel Trachta", icon: "👤" },
  { id: "brand", name: "Majetek kancelář Brand", icon: "🏢" },
  { id: "vps-karosarna", name: "Majetek VPS karosárna", icon: "🔧", loans: true },
  { id: "vps-ucebna", name: "Majetek VPS učebna", icon: "🎓" },
];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const slug = s => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const pocet = n => `${n} ${n === 1 ? "položka" : n > 1 && n < 5 ? "položky" : "položek"}`;

// ---------- Rozcestník sekcí ----------
export async function renderMajetekHome(app, attachTilt) {
  document.title = "Majetek | INTERACTION";
  app.innerHTML = `
    <section class="hero"><h1>Majetek</h1><p>Evidence svěřených předmětů – vyberte sekci</p></section>
    <section class="grid grid-3 mj-grid">${SECTIONS.map(s => `
      <a class="tile mj-tile" href="#majetek-${s.id}">
        <span class="mj-ico">${s.icon}</span>
        <span class="tile-name">${esc(s.name)}</span>
        <span class="tile-stats" data-mj="${s.id}">načítám…</span>
      </a>`).join("")}</section>`;
  if (attachTilt) app.querySelectorAll(".tile").forEach(attachTilt);
  const { data, error } = await supabase.from("assets").select("section,photo_path").is("disposed_at", null);
  for (const s of SECTIONS) {
    const el = app.querySelector(`[data-mj="${s.id}"]`); if (!el) continue;
    if (error) { el.textContent = "chyba načtení"; continue; }
    const own = data.filter(r => r.section === s.id), ph = own.filter(r => r.photo_path).length;
    el.innerHTML = own.length ? `${pocet(own.length)}${ph ? ` · ${ph} s fotkou` : ""}` : "zatím bez položek";
  }
}

// ---------- Sekce ----------
let rows = [], sec = null, q = "", disposals = [], loans = [];
const activeLoan = id => loans.find(l => l.asset_id === id && !l.returned_at);
const czD = iso => new Date(iso).toLocaleDateString("cs-CZ");
// Pozice v seznamu se pamatuje (telefon při focení někdy aplikaci znovu načte – pak se vrátíme na stejné místo)
const POS_KEY = "ia-mj-pos";
const getPos = () => { try { return JSON.parse(sessionStorage.getItem(POS_KEY) || "null"); } catch { return null; } };
const setPos = extra => { try { const o = { ...(getPos() || {}), hash: location.hash, y: Math.round(scrollY), q, ...extra }; sessionStorage.setItem(POS_KEY, JSON.stringify(o)); } catch {} };
let scrollT = null;
addEventListener("scroll", () => { if (!sec || location.hash !== "#majetek-" + sec.id) return; clearTimeout(scrollT); scrollT = setTimeout(() => setPos(), 250); }, { passive: true });
export async function renderMajetekSection(app, s) {
  sec = s;
  const saved = getPos();
  const back = saved && saved.hash === "#majetek-" + s.id ? saved : null;
  q = back?.q || "";
  document.title = `${s.name} | INTERACTION`;
  app.innerHTML = `
    <section class="brand-page wide-page">
      <a class="back" href="#majetek">← Zpět na majetek</a>
      <div class="brand-head brand-head-plain"><div><h2>${esc(s.name)}</h2>
        <p>Umístění upravíte kliknutím na ✎. Fotku pořídíte ikonou 📷 (nebo vložíte ze souboru 🖼); kliknutím na náhled se zvětší.</p></div></div>
      <div class="mj-actions">
        <button type="button" class="btn-save" id="mjAdd">+ Přidat majetek</button>
        <button type="button" class="btn-logout mj-prop" id="mjPropose">📝 Návrh na vyřazení</button>
        <button type="button" class="btn-logout" id="mjPropList">Návrhy ke schválení <span id="mjPropN"></span></button>
        <button type="button" class="btn-logout mj-rm" id="mjRemove">− Odebrat z majetku</button>
        <button type="button" class="btn-logout" id="mjDispList">📄 Vyřazený majetek <span id="mjDispN"></span></button>
      </div>
      <div id="mjPanel"></div>
      <div class="ob-top"><input id="mjQ" class="mj-search" type="search" placeholder="Hledat inv. číslo, popis, výrobní číslo, umístění…" value="${esc(q)}"></div>
      <div id="mjNote"></div>
      <div id="mjBox"><div class="empty">Načítám…</div></div>
    </section>`;
  document.getElementById("mjQ").oninput = e => { q = e.target.value; draw(); setPos(); };
  document.getElementById("mjAdd").onclick = openAddForm;
  document.getElementById("mjRemove").onclick = () => openDisposalForm(document.getElementById("mjPanel"), { sec, rows, onDone: async () => { await load(); showDisposals(); } });
  document.getElementById("mjDispList").onclick = showDisposals;
  document.getElementById("mjPropose").onclick = () => openDisposalForm(document.getElementById("mjPanel"), { sec, rows, mode: "navrh", onDone: async () => { await load(); showProposals(); } });
  document.getElementById("mjPropList").onclick = showProposals;
  await load();
  if (back) {
    scrollTo(0, back.y || 0);
    // čekali jsme na fotku, ale stránka se mezitím znovu načetla → fotka se nepřenesla
    if (back.wait) {
      const r = rows.find(x => x.id === back.wait);
      const n = document.getElementById("mjNote");
      if (r && n) n.innerHTML = `<div class="mj-warn">Telefon při focení aplikaci znovu načetl, takže se fotka k položce <b>${esc(r.inv_no)}</b> nepřenesla. Zkuste to znovu, nebo fotku vložte z galerie tlačítkem 🖼 (fotka už je v telefonu uložená). <button type="button" class="btn-logout" id="mjNoteX">OK</button></div>`;
      document.getElementById("mjNoteX")?.addEventListener("click", () => { n.innerHTML = ""; });
      document.querySelector(`tr[data-id="${back.wait}"]`)?.scrollIntoView({ block: "center" });
      setPos({ wait: null });
    }
  }
}

async function load() {
  const [{ data, error }, dres] = await Promise.all([
    supabase.from("assets").select("*").eq("section", sec.id).is("disposed_at", null).order("inv_no"),
    supabase.from("asset_disposals").select("*").eq("section", sec.id).order("disposal_date", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  const box = document.getElementById("mjBox"); if (!box) return;
  if (error) { box.innerHTML = `<div class="empty">Chyba načtení: ${esc(error.message)}</div>`; return; }
  disposals = dres.data || [];
  loans = [];
  if (sec.loans && data.length) {
    const ids = data.map(r => r.id);
    for (let i = 0; i < ids.length; i += 150) {
      const { data: l } = await supabase.from("asset_loans").select("*").in("asset_id", ids.slice(i, i + 150)).order("loaned_at", { ascending: false });
      loans.push(...(l || []));
    }
  }
  const nd = disposals.filter(d => d.status !== "navrh").length, np = disposals.length - nd;
  const dn = document.getElementById("mjDispN"); if (dn) dn.textContent = nd ? `(${nd})` : "";
  const pn = document.getElementById("mjPropN"); if (pn) { pn.textContent = np ? `(${np})` : ""; pn.parentElement.classList.toggle("mj-haspro", !!np); }
  rows = data.sort((a, b) => a.inv_no.localeCompare(b.inv_no, "cs", { numeric: true })); draw();
}

function draw() {
  const box = document.getElementById("mjBox"); if (!box) return;
  const y = scrollY;
  if (!rows.length) { box.innerHTML = `<div class="empty">V této sekci zatím nejsou žádné položky.</div>`; return; }
  const nq = norm(q);
  const list = nq ? rows.filter(r => norm([r.inv_no, r.description, r.serial, r.location].join(" ")).includes(nq)) : rows;
  const locs = [...new Set(rows.map(r => r.location).filter(Boolean))].sort((a, b) => a.localeCompare(b, "cs"));
  box.innerHTML = `
    <p class="f-note">${pocet(rows.length)}${nq ? ` · zobrazeno ${list.length}` : ""} · ${rows.filter(r => r.photo_path).length} s fotkou${sec.loans ? ` · <b>${rows.filter(r => activeLoan(r.id)).length} půjčeno</b>` : ""}</p>
    <datalist id="mjLocs">${locs.map(l => `<option value="${esc(l)}">`).join("")}</datalist>
    <div class="mj-wrap"><table class="res-table mj-table">
      <thead><tr><th>Foto</th><th>Inv. číslo</th><th>Popis</th><th>Výrobní číslo</th><th>Umístění</th></tr></thead>
      <tbody>${list.map(r => { const ln = sec.loans ? activeLoan(r.id) : null; return `<tr data-id="${r.id}"${ln ? ` class="mj-lent"` : ""}>
        <td class="mj-ph">${r.photo_thumb
          ? `<button type="button" class="mj-thumb" data-view="${r.id}" title="Zvětšit fotku"><img src="${esc(r.photo_thumb)}" alt="Fotka ${esc(r.inv_no)}"></button>`
          : `<button type="button" class="mj-cam" data-cam="${r.id}" title="Vyfotit">📷</button><button type="button" class="mj-cam mj-gal" data-gal="${r.id}" title="Vložit fotku ze souboru / galerie">🖼</button>`}</td>
        <td class="mj-inv">${esc(r.inv_no)}</td>
        <td>${esc(r.description)}${r.proposal_id ? `<div class="mj-propbadge">📝 Návrh na vyřazení ${esc(disposals.find(d => d.id === r.proposal_id)?.proposal_number || "")}</div>` : ""}${ln ? `<div class="mj-loanbadge">Půjčeno: <b>${esc(ln.borrower)}</b>${ln.customer ? ` → ${esc(ln.customer)}` : ""} · od ${czD(ln.loaned_at)}</div>` : ""}${sec.loans ? `<div><button type="button" class="mj-loanbtn" data-loan="${r.id}">🔁 Půjčovna</button></div>` : ""}</td>
        <td class="mj-sn">${esc(r.serial || "")}</td>
        <td class="mj-loc"><span>${r.location ? esc(r.location) : `<span class="muted">neuvedeno</span>`}</span> <button type="button" class="mj-edit" data-edit="${r.id}" title="Upravit umístění">✎</button></td>
      </tr>`; }).join("")}</tbody></table></div>`;
  box.querySelectorAll("[data-cam]").forEach(b => b.onclick = () => pickPhoto(b.dataset.cam, false));
  box.querySelectorAll("[data-gal]").forEach(b => b.onclick = () => pickPhoto(b.dataset.gal, true));
  box.querySelectorAll("[data-view]").forEach(b => b.onclick = () => viewPhoto(rows.find(r => r.id === b.dataset.view)));
  box.querySelectorAll("[data-loan]").forEach(b => b.onclick = () => openLoan(rows.find(r => r.id === b.dataset.loan)));
  box.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editLoc(b.closest("td"), rows.find(r => r.id === b.dataset.edit)));
  scrollTo(0, y); // překreslení seznamu nesmí posunout stránku
}

// ---------- Přidání majetku ----------
function openAddForm() {
  const panel = document.getElementById("mjPanel");
  const locs = [...new Set(rows.map(r => r.location).filter(Boolean))].sort((a, b) => a.localeCompare(b, "cs"));
  panel.innerHTML = `<div class="res-card mj-form">
    <h3 class="ob-h3">Přidat majetek – ${esc(sec.name)}</h3>
    <div class="sk-grid">
      <label>Inventární číslo *<input id="aInv" placeholder="např. S 26/0101"></label>
      <label>Popis *<input id="aDesc"></label>
      <label>Výrobní číslo<input id="aSn"></label>
      <label>Umístění<input id="aLoc" list="mjAddLocs"></label>
    </div>
    <datalist id="mjAddLocs">${locs.map(l => `<option value="${esc(l)}">`).join("")}</datalist>
    <p class="f-note">Fotku přidáte po uložení ikonou 📷 u nové položky v seznamu.</p>
    <div class="auth-msg" id="aMsg"></div>
    <button type="button" class="btn-save" id="aSave">Uložit do majetku</button> <button type="button" class="btn-logout" id="aCancel">Zrušit</button>
  </div>`;
  panel.scrollIntoView({ block: "start", behavior: "smooth" });
  const $ = id => document.getElementById(id);
  $("aInv").focus();
  $("aCancel").onclick = () => { panel.innerHTML = ""; };
  $("aSave").onclick = async () => {
    const inv = $("aInv").value.trim().replace(/\s+/g, " "), desc = $("aDesc").value.trim();
    if (!inv || !desc) { $("aMsg").textContent = "Vyplňte inventární číslo a popis."; return; }
    if (rows.some(r => norm(r.inv_no) === norm(inv))) { $("aMsg").textContent = `Inventární číslo ${inv} už v této sekci je.`; return; }
    $("aSave").disabled = true;
    const { data, error } = await supabase.from("assets").insert({ section: sec.id, inv_no: inv, description: desc, serial: $("aSn").value.trim() || null, location: $("aLoc").value.trim() || null }).select().single();
    if (error) { $("aSave").disabled = false; $("aMsg").textContent = error.code === "23505" ? `Inventární číslo ${inv} už v této sekci existuje (možná mezi vyřazeným majetkem).` : "Uložení se nepodařilo: " + error.message; return; }
    panel.innerHTML = `<div class="mj-ok-msg">✓ Přidáno: <b>${esc(inv)}</b> – ${esc(desc)}</div>`;
    await load();
    document.querySelector(`tr[data-id="${data.id}"]`)?.scrollIntoView({ block: "center" });
    document.querySelector(`tr[data-id="${data.id}"]`)?.classList.add("mj-new");
  };
}

// ---------- Půjčovna (jen VPS karosárna) ----------
function openLoan(r) {
  const ln = activeLoan(r.id), hist = loans.filter(l => l.asset_id === r.id && l.returned_at);
  const names = [...new Set(["Kirchner Michal", "Trachta Karel", ...loans.map(l => l.borrower)])];
  const custs = [...new Set(loans.map(l => l.customer).filter(Boolean))];
  const back = document.createElement("div");
  back.className = "mjv-back";
  back.innerHTML = `<div class="mjv-box mj-loanbox" role="dialog" aria-modal="true">
    <div class="mjv-head"><strong>🔁 Půjčovna · ${esc(r.inv_no)} · ${esc(r.description)}</strong><button type="button" class="mjv-x" aria-label="Zavřít">×</button></div>
    <div class="mj-loanbody">${ln ? `
      <div class="mj-loancur">Půjčeno od <b>${czD(ln.loaned_at)}</b><br>Komu (INTERACTION): <b>${esc(ln.borrower)}</b>${ln.customer ? `<br>Zákazník: <b>${esc(ln.customer)}</b>` : ""}</div>
      <button type="button" class="btn-save" id="lRet">✓ Potvrdit vráceno (dnes)</button>` : `
      <label>Komu půjčuji (z INTERACTIONu) *<input id="lWho" list="lWhoL" placeholder="Jméno a příjmení"></label>
      <datalist id="lWhoL">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      <label>Zákazník (nepovinné)<input id="lCust" list="lCustL" placeholder="Komu se půjčuje u zákazníka"></label>
      <datalist id="lCustL">${custs.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      <p class="f-note">Datum půjčení se doplní automaticky (dnes).</p>
      <button type="button" class="btn-save" id="lSave">Půjčit</button>`}
      <div class="auth-msg" id="lMsg"></div>
      ${hist.length ? `<h4 class="sk-h4">Historie půjčení</h4><div class="mj-loanhist">${hist.map(h => `<div>${czD(h.loaned_at)} – ${czD(h.returned_at)} · <b>${esc(h.borrower)}</b>${h.customer ? ` → ${esc(h.customer)}` : ""}</div>`).join("")}</div>` : ""}
    </div></div>`;
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("mousedown", e => { if (e.target === back) close(); });
  back.querySelector(".mjv-x").onclick = close;
  document.body.appendChild(back);
  const msg = back.querySelector("#lMsg");
  if (ln) back.querySelector("#lRet").onclick = async e => {
    e.target.disabled = true;
    const { error } = await supabase.from("asset_loans").update({ returned_at: new Date().toISOString() }).eq("id", ln.id);
    if (error) { msg.textContent = "Uložení se nepodařilo: " + error.message; e.target.disabled = false; return; }
    ln.returned_at = new Date().toISOString(); close(); draw();
  };
  else {
    back.querySelector("#lWho").focus();
    back.querySelector("#lSave").onclick = async e => {
      const who = back.querySelector("#lWho").value.trim(), cust = back.querySelector("#lCust").value.trim();
      if (!who) { msg.textContent = "Vyplňte, komu z INTERACTIONu půjčujete."; return; }
      e.target.disabled = true;
      const { data, error } = await supabase.from("asset_loans").insert({ asset_id: r.id, borrower: who, customer: cust || null }).select().single();
      if (error) { msg.textContent = error.code === "23505" ? "Položka už je půjčená – obnovte stránku." : "Uložení se nepodařilo: " + error.message; e.target.disabled = false; return; }
      loans.unshift(data); close(); draw();
    };
  }
}

function showProposals() {
  const panel = document.getElementById("mjPanel");
  panel.innerHTML = `<div class="res-card mj-form"><h3 class="ob-h3">Návrhy na vyřazení – ${esc(sec.name)}</h3>
    <p class="f-note">Po schválení se z návrhu stane vyřazovací protokol (nové číslo V/…), položky zmizí z majetku a zůstanou v historii vyřazených.</p>
    ${proposalsHtml(disposals)}<button type="button" class="btn-logout" id="plClose">Zavřít</button></div>`;
  panel.querySelectorAll("[data-dpdf]").forEach(b => b.onclick = () => printDisposal(disposals.find(d => d.id === b.dataset.dpdf), sec, b.dataset.ph === "1"));
  panel.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
    const d = disposals.find(x => x.id === b.dataset.approve);
    if (!confirm(`Schválit návrh ${d.proposal_number} a vyřadit ${pocet(d.items.length)}?\n\nPoložky zmizí z majetku a vytvoří se vyřazovací protokol (PDF).`)) return;
    b.disabled = true;
    try { const upd = await approveProposal(d); await printDisposal(upd, sec); await load(); showDisposals(); }
    catch (e) { alert("Schválení se nepodařilo: " + e.message); b.disabled = false; }
  });
  panel.querySelectorAll("[data-cancelp]").forEach(b => b.onclick = async () => {
    const d = disposals.find(x => x.id === b.dataset.cancelp);
    if (!confirm(`Zrušit návrh ${d.proposal_number}?\n\nPoložky zůstanou v majetku a označení „Návrh na vyřazení“ zmizí.`)) return;
    try { await cancelProposal(d); await load(); showProposals(); } catch (e) { alert("Zrušení se nepodařilo: " + e.message); }
  });
  document.getElementById("plClose").onclick = () => { panel.innerHTML = ""; };
  panel.scrollIntoView({ block: "start", behavior: "smooth" });
}

function showDisposals() {
  const panel = document.getElementById("mjPanel");
  panel.innerHTML = `<div class="res-card mj-form"><h3 class="ob-h3">Vyřazený majetek – ${esc(sec.name)}</h3>${disposalsHtml(disposals)}
    <button type="button" class="btn-logout" id="dlClose">Zavřít</button></div>`;
  panel.querySelectorAll("[data-dpdf]").forEach(b => b.onclick = () => printDisposal(disposals.find(d => d.id === b.dataset.dpdf), sec, b.dataset.ph === "1"));
  panel.querySelectorAll("[data-restore]").forEach(b => b.onclick = async () => {
    const d = disposals.find(x => x.id === b.dataset.restore);
    const ids = b.dataset.item ? [b.dataset.item] : d.items.filter(i => !i.restored_at).map(i => i.id);
    const what = b.dataset.item ? `položku ${d.items.find(i => i.id === b.dataset.item).inv_no}` : pocet(ids.length);
    if (!confirm(`Vrátit ${what} zpět do majetku?\n\nProtokol ${d.number} zůstane v historii, u položky se zapíše, že byla vrácena.`)) return;
    b.disabled = true;
    try { await restoreItems(d, ids); await load(); showDisposals(); }
    catch (e) { alert("Vrácení se nepodařilo: " + e.message); b.disabled = false; }
  });
  document.getElementById("dlClose").onclick = () => { panel.innerHTML = ""; };
  panel.scrollIntoView({ block: "start", behavior: "smooth" });
}

function editLoc(td, r) {
  td.innerHTML = `<input class="mj-locin" list="mjLocs" value="${esc(r.location || "")}" placeholder="Umístění"><button type="button" class="btn-save mj-ok">Uložit</button><button type="button" class="btn-logout mj-no">Zrušit</button>`;
  const inp = td.querySelector("input"); inp.focus(); inp.select();
  const save = async () => {
    const v = inp.value.trim() || null;
    if (v === (r.location || null)) { draw(); return; }
    td.querySelectorAll("button,input").forEach(x => x.disabled = true);
    const { error } = await supabase.from("assets").update({ location: v, updated_at: new Date().toISOString() }).eq("id", r.id);
    if (error) { alert("Uložení se nepodařilo: " + error.message); draw(); return; }
    r.location = v; draw();
  };
  td.querySelector(".mj-ok").onclick = save;
  td.querySelector(".mj-no").onclick = draw;
  inp.onkeydown = e => { if (e.key === "Enter") save(); if (e.key === "Escape") draw(); };
}

// ---------- Fotky ----------
// Políčka pro výběr fotky jsou trvale v dokumentu (mimo tabulku) – iPhone jinak fotku po překreslení nevrátí.
const mkPicker = cam => { const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; if (cam) i.setAttribute("capture", "environment");
  i.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0"; i.tabIndex = -1; i.setAttribute("aria-hidden", "true"); document.body.appendChild(i); return i; };
let camPick = null, galPick = null, target = null;
function pickPhoto(id, fromGallery) {
  if (!camPick) { camPick = mkPicker(true); galPick = mkPicker(false);
    [camPick, galPick].forEach(p => p.addEventListener("cancel", () => { target = null; setPos({ wait: null }); }));
    [camPick, galPick].forEach(p => p.addEventListener("change", () => { const f = p.files?.[0]; p.value = ""; usePhoto(f, p === galPick); })); }
  target = id;
  setPos({ wait: fromGallery ? null : id });
  const p = fromGallery ? galPick : camPick; p.value = ""; p.click();
}
function loadImg(file) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(u); res(img); }; img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Fotku se nepodařilo přečíst.")); }; img.src = u; });
}
async function shrink(file) {
  const img = await loadImg(file), w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", QUALITY));
  const t = document.createElement("canvas"); t.width = t.height = THUMB; const s = Math.min(w, h);
  t.getContext("2d").drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, THUMB, THUMB);
  return { blob, thumb: t.toDataURL("image/jpeg", THUMB_Q) };
}
async function usePhoto(file, fromGallery) {
  const id = target; target = null;
  setPos({ wait: null });
  const r = rows.find(x => x.id === id);
  if (!file || !r) return;
  if (file.type && !file.type.startsWith("image/")) { alert("Vybraný soubor není obrázek."); return; }
  const cell = document.querySelector(`tr[data-id="${id}"] .mj-ph`); if (cell) cell.innerHTML = `<span class="muted">nahrávám…</span>`;
  try {
    const shot = await shrink(file);
    const path = `${r.section}/${slug(r.inv_no)}-${Date.now()}.jpg`;
    const { error: e1 } = await supabase.storage.from(BUCKET).upload(path, shot.blob, { contentType: "image/jpeg" });
    if (e1) throw e1;
    const at = fromGallery && file.lastModified ? new Date(file.lastModified) : new Date();
    const { error: e2 } = await supabase.from("assets").update({ photo_path: path, photo_thumb: shot.thumb, photo_at: at.toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
    if (e2) { supabase.storage.from(BUCKET).remove([path]).catch(() => {}); throw e2; }
    if (r.photo_path) supabase.storage.from(BUCKET).remove([r.photo_path]).catch(() => {});
    Object.assign(r, { photo_path: path, photo_thumb: shot.thumb, photo_at: at.toISOString() });
  } catch (e) {
    alert(/heic|heif/i.test(file.name + file.type) ? "Fotku ve formátu HEIC (iPhone) tento prohlížeč neumí otevřít. Vložte ji přímo z telefonu, nebo ji uložte jako JPG." : "Fotku se nepodařilo uložit: " + e.message);
  }
  draw();
}

function viewPhoto(r) {
  const back = document.createElement("div");
  back.className = "mjv-back";
  back.innerHTML = `<div class="mjv-box" role="dialog" aria-modal="true">
    <div class="mjv-head"><strong>${esc(r.inv_no)} · ${esc(r.description)}</strong><button type="button" class="mjv-x" aria-label="Zavřít">×</button></div>
    <div class="mjv-img"><img alt="Fotka" src="${esc(r.photo_thumb)}"><span class="mjv-load">Načítám fotku…</span></div>
    <div class="mjv-meta">${r.photo_at ? "Pořízeno " + new Date(r.photo_at).toLocaleString("cs-CZ", { dateStyle: "short", timeStyle: "short" }) : ""}</div>
    <div class="mjv-act"><button type="button" data-a="cam">📷 Vyfotit znovu</button><button type="button" data-a="gal">🖼 Vložit jinou fotku</button><button type="button" data-a="del" class="red">Smazat fotku</button><button type="button" data-a="close" class="ghost">Zavřít</button></div></div>`;
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("mousedown", e => { if (e.target === back) close(); });
  back.querySelector(".mjv-x").onclick = close;
  back.querySelector('[data-a="close"]').onclick = close;
  back.querySelector('[data-a="cam"]').onclick = () => { close(); pickPhoto(r.id, false); };
  back.querySelector('[data-a="gal"]').onclick = () => { close(); pickPhoto(r.id, true); };
  back.querySelector('[data-a="del"]').onclick = async () => {
    if (!confirm(`Smazat fotku u položky ${r.inv_no}?`)) return;
    const { error } = await supabase.from("assets").update({ photo_path: null, photo_thumb: null, photo_at: null, updated_at: new Date().toISOString() }).eq("id", r.id);
    if (error) return alert("Smazání se nepodařilo: " + error.message);
    supabase.storage.from(BUCKET).remove([r.photo_path]).catch(() => {});
    Object.assign(r, { photo_path: null, photo_thumb: null, photo_at: null });
    close(); draw();
  };
  document.body.appendChild(back);
  const img = back.querySelector("img"), ld = back.querySelector(".mjv-load");
  supabase.storage.from(BUCKET).createSignedUrl(r.photo_path, 600).then(({ data, error }) => {
    if (error || !data) { ld.textContent = "Velkou fotku se nepodařilo načíst (zobrazen náhled)."; return; }
    img.onload = () => ld.remove(); img.src = data.signedUrl;
  });
}
