// Středisko 104 – rozcestník: dashboard obratu a nákladů + dvě prasátka (obrat / náklady)
import { supabase } from "./supabase.js?v=20261209b";
import { SERVICES } from "./obrat.js?v=20261207d";
import { CATS, loadCosts, loadCostPlans, costPlan, costPlanText, costVal, grossVal, isPaid, isOther, isVyd } from "./naklady.js?v=20261210c";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MON = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"];
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const kc = v => Number(v || 0).toLocaleString("cs-CZ", { maximumFractionDigits: 0 }) + " Kč";
const C_REV = "#2F6BC8", C_COST = "#E91929";
const sumOf = a => a.reduce((t, i) => t + Number(i.amount), 0);
const csum = a => a.reduce((t, i) => t + grossVal(i), 0); // spotřeba: všechny výdejky
const cnet = a => a.reduce((t, i) => t + costVal(i), 0); // po odečtení uhrazeného materiálu a výdejek jiných středisek

let rev = [], yrs = [], cost = [], cplans = [], year = new Date().getFullYear();

export async function renderStredisko(app) {
  document.title = "Středisko 104 | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page ob-page st-page">
      <a class="back" href="#">← Zpět na úvod</a>
      <div class="brand-head brand-head-plain"><div><h2>Středisko 104</h2>
        <p>Obrat a náklady střediska na jednom místě. Vidí jen administrátor.</p></div></div>
      <div id="stBox"><div class="empty">Načítám…</div></div>
    </section>`;
  try {
    const [a, b, c, d] = await Promise.all([supabase.from("rev_items").select("year,month,service,client,amount"), supabase.from("rev_years").select("*"), loadCosts(), loadCostPlans()]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    rev = a.data; yrs = b.data; cost = c; cplans = d;
  } catch (e) { document.getElementById("stBox").innerHTML = `<div class="empty">Chyba načtení: ${esc(e.message)}</div>`; return; }
  draw();
}

function revActual(y, s) {
  const its = rev.filter(i => i.year === y && i.service === s);
  if (its.length) return sumOf(its);
  const r = yrs.find(r => r.year === y && r.service === s); return r?.actual != null ? Number(r.actual) : 0;
}
const revPlan = (y, s) => { const r = yrs.find(r => r.year === y && r.service === s); return r?.plan != null ? Number(r.plan) : null; };

function draw() {
  const box = document.getElementById("stBox"); if (!box) return;
  const yl = [...new Set([...rev.map(i => i.year), ...yrs.map(r => r.year), ...cost.map(i => i.year), new Date().getFullYear()])].sort((a, b) => b - a);
  const tot = SERVICES.reduce((t, s) => t + revActual(year, s.id), 0);
  const ptot = SERVICES.reduce((t, s) => t + (revPlan(year, s.id) || 0), 0);
  const yc = cost.filter(i => i.year === year), ycv = yc.filter(i => i.kind !== "uhrazeno"), ctot = csum(yc), cn = cnet(yc), hasDed = yc.some(i => !isVyd(i)), cp = costPlan(cplans, year), lastC = csum(cost.filter(i => i.year === year - 1));
  const pct = ptot ? Math.round(tot / ptot * 100) : null;
  // měsíční řady
  const rm = MON.map((_, k) => sumOf(rev.filter(i => i.year === year && i.month === k + 1)));
  const cm = MON.map((_, k) => csum(yc.filter(i => i.month === k + 1)));
  const max = Math.max(1, ...rm, ...cm);
  const hasMonthly = rm.some(v => v) || cm.some(v => v);
  box.innerHTML = `
    <div class="ob-top"><label>Rok <select id="stYear">${yl.map(y => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
      <a class="btn-save ob-addbtn st-pairbtn" href="#parovani">🔗 Párování obrat × náklady</a></div>

    <h3 class="st-h"><span class="st-sw" style="background:${C_REV}"></span>Obrat ${year}</h3>
    <div class="ob-hero">
      <div><div class="ob-hl">Obrat celkem</div><div class="ob-hv">${kc(tot)}</div>
        <div class="ob-hp">${ptot ? `plán ${kc(ptot)} · ${tot >= ptot ? `<b class="ob-ok">nad plánem o ${kc(tot - ptot)}</b>` : `<b class="ob-bad">do plánu chybí ${kc(ptot - tot)}</b>`}` : "plán nezadán"}</div></div>
      <div class="ob-ring" style="--p:${ptot ? Math.min(tot / ptot * 100, 100) : 0}">${pct != null ? `<b>${pct} %</b><small>plánu</small>` : ""}</div>
      <div class="ob-hs"><div class="ob-hl">Obrat − spotřeba materiálu</div><div class="ob-hv2">${kc(tot - ctot)}</div>
        <div class="ob-hp">${ctot ? `spotřeba tvoří ${tot ? Math.round(ctot / tot * 100) : 0} % obratu` : "náklady za tento rok nejsou zadané"}</div>
        ${hasDed ? `<div class="nk-net">po odečtení uhrazeného a jiných středisek: <b>${kc(tot - cn)}</b></div>` : ""}</div>
    </div>
    <div class="ob-cards st-cards">${SERVICES.filter(s => s.id !== "elearn" || revActual(year, s.id) || revPlan(year, s.id)).map(s => {
      const a = revActual(year, s.id), p = revPlan(year, s.id);
      return `<div class="ob-card" style="border-top-color:${s.color}"><div class="ob-cn">${s.name}</div><div class="ob-cv">${kc(a)}</div>
        <div class="ob-cp">${p ? `plán ${kc(p)} · <b class="${a >= p ? "ob-ok" : "ob-bad"}">${Math.round(a / p * 100)} %</b>` : "plán nezadán"}</div>
        ${p ? `<div class="ob-bar"><i style="width:${Math.min(a / p, 1) * 100}%;background:${s.color}"></i></div>` : ""}</div>`; }).join("")}</div>

    <h3 class="st-h"><span class="st-sw" style="background:${C_COST}"></span>Náklady ${year}</h3>
    ${yc.length ? `<div class="ob-hero">
      <div><div class="ob-hl">Náklady celkem</div><div class="ob-hv">${kc(ctot)}</div>
        <div class="ob-hp">${costPlanText(cn, cp, kc)}${cp && hasDed ? " <small>(po odečtení 1. a 2.)</small>" : ""}</div>
        <div class="ob-hp">${ycv.length} výdejek · průměr ${kc(ctot / Math.max(1, new Set(ycv.map(i => i.month)).size))} za měsíc s výdejkou</div>
        ${hasDed ? `<div class="nk-net">Spotřeba po odečtení: <b>${kc(cn)}</b></div><div class="ob-hp nk-ded">${yc.some(isPaid) ? `<span>1. uhrazený materiál: <b>−${kc(sumOf(yc.filter(isPaid)))}</b></span>` : ""}${yc.some(isOther) ? `<span>2. nepatří mně (jiná střediska): <b>−${kc(sumOf(yc.filter(isOther)))}</b></span>` : ""}</div>` : ""}</div>
      <div class="ob-ring nk-ring${cp && cn > cp ? " over" : ""}" style="--p:${cp ? Math.min(cn / cp * 100, 100) : 0}">${cp ? `<b>${Math.round(cn / cp * 100)} %</b><small>plánu</small>` : ""}</div>
      <div class="ob-hs"><div class="ob-hl">Rok ${year - 1}</div><div class="ob-hv2">${lastC ? kc(lastC) : "–"}</div>
        <div class="ob-hp">${lastC ? (ctot <= lastC ? `letos zatím o <b class="ob-ok">${kc(lastC - ctot)}</b> méně` : `letos o <b class="ob-bad">${kc(ctot - lastC)}</b> víc`) : "za loňský rok nejsou náklady zadané"}</div></div>
    </div>` : ""}
    ${yc.length ? `<div class="ob-cards st-cards">
      ${CATS.map(c => { const v = csum(yc.filter(i => i.category === c.id)); return `<div class="ob-card" style="border-top-color:${c.color}"><div class="ob-cn">${c.name}</div><div class="ob-cv">${kc(v)}</div>
        <div class="ob-cp">${ctot ? Math.round(v / ctot * 100) : 0} % nákladů</div><div class="ob-bar"><i style="width:${ctot ? v / ctot * 100 : 0}%;background:${c.color}"></i></div></div>`; }).join("")}
    </div>` : `<div class="empty">Za rok ${year} nejsou zadané žádné náklady.</div>`}

    ${hasMonthly ? `<h3 class="st-h">Obrat a náklady po měsících</h3>
    <div class="st-chart">
      <div class="st-leg"><span><i style="background:${C_REV}"></i>Obrat</span><span><i style="background:${C_COST}"></i>Náklady</span></div>
      <div class="st-plot">${MON.map((m, k) => `<div class="st-col" tabindex="0" data-tip="${MONTHS[k]}: obrat ${kc(rm[k])}, náklady ${kc(cm[k])}">
        <div class="st-bars"><i style="height:${rm[k] / max * 100}%;background:${C_REV}"></i><i style="height:${cm[k] / max * 100}%;background:${C_COST}"></i></div>
        </div>`).join("")}</div>
      <div class="st-xl">${MON.map(m => `<span>${m}</span>`).join("")}</div>
      <div class="st-tip" id="stTip" hidden></div>
      <details class="st-tbl"><summary>Zobrazit jako tabulku</summary><table class="res-table ob-table"><thead><tr><th>Měsíc</th><th class="num">Obrat</th><th class="num">Náklady</th><th class="num">Rozdíl</th></tr></thead><tbody>
        ${MON.map((m, k) => `<tr><td>${MONTHS[k]}</td><td class="num">${kc(rm[k])}</td><td class="num">${kc(cm[k])}</td><td class="num">${kc(rm[k] - cm[k])}</td></tr>`).join("")}</tbody></table></details>
    </div>` : ""}

    <div class="st-pigs">
      <a class="st-pig st-in" href="#obrat" aria-label="Otevřít obrat – přidávání a seznam položek">
        ${pigSvg("in")}
        <div class="st-pl"><b>Obrat</b><span>${kc(tot)}</span><small>klikni pro detail, zadávání a import faktur</small></div>
      </a>
      <a class="st-pig st-out" href="#naklady" aria-label="Otevřít náklady – výdejky">
        ${pigSvg("out")}
        <div class="st-pl"><b>Náklady</b><span>${kc(ctot)}</span><small>klikni pro detail a zadávání výdejek</small></div>
      </a>
    </div>`;
  document.getElementById("stYear").onchange = e => { year = +e.target.value; draw(); };
  const tip = document.getElementById("stTip");
  if (tip) box.querySelectorAll(".st-col").forEach(c => {
    const show = () => { tip.textContent = c.dataset.tip; tip.hidden = false; const r = c.getBoundingClientRect(), p = c.closest(".st-chart").getBoundingClientRect(); tip.style.left = Math.min(Math.max(r.left - p.left + r.width / 2, 90), p.width - 90) + "px"; };
    c.onmouseenter = show; c.onfocus = show; c.onmouseleave = c.onblur = () => tip.hidden = true;
  });
}

// vlastní kreslené prasátko (SVG); mode "in" = mince padají dovnitř, "out" = vypadávají ven
function pigSvg(mode) {
  const coin = (cls, x) => `<g class="st-coin ${cls}"><circle r="11" fill="#F6C343" stroke="#C9962A" stroke-width="2.5"/><text y="4" text-anchor="middle" font-size="9" font-weight="700" fill="#8A6414">Kč</text></g>`;
  return `<svg class="st-svg" viewBox="0 0 220 200" aria-hidden="true">
    <ellipse class="st-shadow" cx="110" cy="190" rx="62" ry="6" fill="rgba(0,0,0,.08)"/>
    <g class="st-float"><g class="st-body">
      <rect x="62" y="150" width="18" height="34" rx="7" fill="#E98AA5"/><rect x="138" y="150" width="18" height="34" rx="7" fill="#E98AA5"/>
      <path class="st-tail" d="M182 112c14-4 18 10 8 14s-6 14 4 10" fill="none" stroke="#E98AA5" stroke-width="5" stroke-linecap="round"/>
      <ellipse cx="110" cy="118" rx="76" ry="56" fill="#F7A8BE"/>
      <path class="st-ear" d="M58 78 L64 48 L86 70 Z" fill="#E98AA5"/>
      <ellipse cx="44" cy="122" rx="20" ry="16" fill="#E98AA5"/>
      <ellipse cx="38" cy="122" rx="3.5" ry="5" fill="#B8566F"/><ellipse cx="50" cy="122" rx="3.5" ry="5" fill="#B8566F"/>
      <g class="st-eye"><circle cx="72" cy="100" r="6" fill="#2b2b2b"/><circle cx="74" cy="98" r="2" fill="#fff"/></g>
      <rect x="96" y="64" width="34" height="7" rx="3.5" fill="#B8566F"/>
      ${mode === "out" ? `<ellipse cx="114" cy="173" rx="14" ry="4" fill="#B8566F"/>` : ""}
    </g></g>
    ${mode === "in" ? coin("c1", 113) + coin("c2", 113) + coin("c3", 113) : coin("o1", 114) + coin("o2", 114) + coin("o3", 114)}
  </svg>`;
}
