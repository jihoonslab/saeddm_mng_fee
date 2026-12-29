
'use strict';
const SEED = window.APT_SEED || {months:[], items:[]};
const GROUPS = [
  {k:'gen',  n:'일반관리비', icon:'🏢'},
  {k:'heat', n:'난방비',     icon:'🔥'},
  {k:'elec', n:'전기료',     icon:'⚡'},
  {k:'water',n:'수도료',     icon:'💧'},
];
const GN = Object.fromEntries(GROUPS.map(g=>[g.k,g]));
const STACK = ['gen','elec','water','heat']; // bottom → top
const LS = 'aptfee.v1';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Math.round(n).toLocaleString('ko-KR');
const mk = (y,m) => `${y}-${String(m).padStart(2,'0')}`;
const pk = k => { const [y,m] = k.split('-').map(Number); return {y,m}; };
const shift = (k,d) => { let {y,m} = pk(k); m += d; while(m>12){m-=12;y++} while(m<1){m+=12;y--} return mk(y,m); };
const label = k => { const {y,m} = pk(k); return `${y}년 ${m}월`; };
const shortLabel = k => { const {y,m} = pk(k); return `${String(y).slice(2)}년 ${m}월`; };
const man = v => { if(v===0) return '0'; const x = v/10000; return (Math.abs(x)>=10 || Number.isInteger(x) ? Math.round(x*10)/10 : x.toFixed(1)).toString().replace(/\.0$/,'') + '만'; };
const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/* ---------- state ---------- */
let S, MAP = null, VIEW = false; // VIEW: 링크로 받은 사람의 보기 전용 모드
// 다른 상태로 통째로 바꿀 때(초기화·백업 불러오기): 동기화 시 이 기기의 내용이 우선하도록 시각을 갱신
function replaceState(next){
  const now = Date.now(), old = S || {months:{}};
  next.deleted = Object.assign({}, next.deleted || {});
  Object.keys(old.months || {}).forEach(k => { if(!next.months[k]) next.deleted[k] = now; });
  Object.keys(next.months).forEach(k => { next.months[k] = {...next.months[k], updated: now}; delete next.deleted[k]; });
  next.titleUpdated = now;
  return next;
}
function seedState(){
  const s = {v:1, title:'우리집 아파트 관리비', items:[], months:{}};
  SEED.items.forEach(([n,g]) => s.items.push({name:n, group:g}));
  SEED.months.forEach((m,i) => {
    const vals = {};
    SEED.items.forEach(([n,,a]) => { if(a[i]) vals[n] = a[i]; });
    s.months[m] = {vals, src:'seed'};
  });
  return s;
}
function load(){
  try { const j = JSON.parse(localStorage.getItem(LS)); if(j && j.months && j.items) return j; } catch(e){}
  const s = seedState(); try{ localStorage.setItem(LS, JSON.stringify(s)); }catch(e){}
  return s;
}
function save(){
  MAP = null;
  if(VIEW) return true; // 보기 전용: 이 기기에 저장하지 않음
  try { localStorage.setItem(LS, JSON.stringify(S)); if(window.Sync) Sync.schedule(); return true; }
  catch(e){ toast('저장 공간에 저장하지 못했습니다: ' + e.message); return false; }
}
function guessGroup(n){
  if(/전기|TV|티비/i.test(n)) return 'elec';
  if(/수도|하수|물이용|상수/.test(n)) return 'water';
  if(/난방|급탕|온수|열요금|열사용/.test(n)) return 'heat';
  return 'gen';
}
function groupOf(n){
  if(!MAP){ MAP = {}; S.items.forEach(it => MAP[it.name] = it.group); }
  return MAP[n] || guessGroup(n);
}
const monthKeys = () => Object.keys(S.months).sort();
function summary(k){
  const mo = S.months[k]; if(!mo) return null;
  const g = {gen:0, heat:0, elec:0, water:0};
  for(const [n,v] of Object.entries(mo.vals)) g[groupOf(n)] += v;
  return {g, total: g.gen+g.heat+g.elec+g.water};
}
const val = (k,n) => S.months[k] ? (S.months[k].vals[n] || 0) : null;

/* ---------- images (IndexedDB) ---------- */
const IDB = {
  db:null,
  open(){
    if(this.db) return Promise.resolve(this.db);
    return new Promise((res,rej) => {
      if(!window.indexedDB) return rej(new Error('IndexedDB 미지원'));
      const r = indexedDB.open('aptfee', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('img');
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn){
    const db = await this.open();
    return new Promise((res,rej) => {
      const t = db.transaction('img', mode), st = t.objectStore('img');
      const q = fn(st);
      t.oncomplete = () => res(q && q.result);
      t.onerror = () => rej(t.error);
    });
  },
  get(k){ return this.tx('readonly', s => s.get(k)).catch(() => null); },
  put(k,v){ return this.tx('readwrite', s => s.put(v,k)); },
  del(k){ return this.tx('readwrite', s => s.delete(k)).catch(()=>{}); },
  clear(){ return this.tx('readwrite', s => s.clear()).catch(()=>{}); },
};

async function getImage(k){
  const d = await IDB.get(k);
  if(d) return d;
  return window.Sync ? await Sync.fetchImage(k) : null;
}
const stamp = () => Date.now();
function tombstone(k){ S.deleted = S.deleted || {}; S.deleted[k] = stamp(); }

/* ---------- UI state ---------- */
let cur = null, tab = null;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(()=>t.classList.remove('on'), Math.max(2600, msg.length * 70)); }

function deltaHTML(c, b, compact){
  if(b == null) return `<span class="d na">${compact?'—':'비교 없음'}</span>`;
  const d = c - b;
  if(d === 0) return `<span class="d eq">${compact?'0':'변동 없음'}</span>`;
  const p = b ? d/Math.abs(b)*100 : null;
  const pct = p!=null && isFinite(p) ? ` <small>(${d>0?'+':''}${p.toFixed(1)}%)</small>` : '';
  return `<span class="d ${d>0?'up':'down'}">${d>0?'▲':'▼'} ${fmt(Math.abs(d))}${compact?'':pct}</span>`;
}
function dcell(c, b){
  if(b == null) return `<td class="dc na">—</td>`;
  const d = c - b;
  if(d === 0) return `<td class="dc eq">0</td>`;
  return `<td class="dc ${d>0?'up':'down'}">${d>0?'+':'−'}${fmt(Math.abs(d))}</td>`;
}

/* ---------- hero ---------- */
// 짙은 남색 위로 푸른 물결이 겹치고, 물결 윗선을 따라 가는 빛줄기가 지나가는 배경
const HERO_BG = `<svg class="hero-bg" viewBox="0 0 1200 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="hbBase" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1833"/><stop offset=".55" stop-color="#11224a"/><stop offset="1" stop-color="#16306a"/></linearGradient>
    <radialGradient id="hbGlow" cx=".78" cy=".55" r=".6"><stop offset="0" stop-color="#4f8cff" stop-opacity=".55"/><stop offset="1" stop-color="#4f8cff" stop-opacity="0"/></radialGradient>
    <linearGradient id="hbW1" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1a3a92"/><stop offset=".6" stop-color="#2353c4"/><stop offset="1" stop-color="#2d63dc"/></linearGradient>
    <linearGradient id="hbW2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a5fd6"/><stop offset="1" stop-color="#1c46b2"/></linearGradient>
    <linearGradient id="hbW3" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2f66de"/><stop offset=".5" stop-color="#3a74ea"/><stop offset="1" stop-color="#2a5ad0"/></linearGradient>
    <linearGradient id="hbW4" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f7af0"/><stop offset="1" stop-color="#2b5ccf"/></linearGradient>
    <linearGradient id="hbLine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#bcd4ff" stop-opacity=".15"/><stop offset=".5" stop-color="#d6e4ff" stop-opacity=".75"/><stop offset="1" stop-color="#bcd4ff" stop-opacity=".35"/></linearGradient>
  </defs>
  <rect width="1200" height="520" fill="url(#hbBase)"/>
  <rect width="1200" height="520" fill="url(#hbGlow)"/>
  <path d="M0,215 C170,150 330,300 560,235 C780,172 960,95 1200,140 L1200,520 L0,520 Z" fill="url(#hbW1)" opacity=".92"/>
  <path d="M0,215 C170,150 330,300 560,235 C780,172 960,95 1200,140" fill="none" stroke="url(#hbLine)" stroke-width="2"/>
  <path d="M0,300 C200,240 380,270 580,330 C790,392 980,260 1200,225 L1200,520 L0,520 Z" fill="url(#hbW2)" opacity=".85"/>
  <path d="M0,300 C200,240 380,270 580,330 C790,392 980,260 1200,225" fill="none" stroke="url(#hbLine)" stroke-width="1.6"/>
  <path d="M0,255 C240,330 470,215 720,300 C900,362 1060,340 1200,305" fill="none" stroke="#ffffff" stroke-opacity=".16" stroke-width="1.4"/>
  <path d="M0,395 C230,335 430,350 650,405 C870,460 1030,380 1200,360 L1200,520 L0,520 Z" fill="url(#hbW3)" opacity=".82"/>
  <path d="M0,395 C230,335 430,350 650,405 C870,460 1030,380 1200,360" fill="none" stroke="url(#hbLine)" stroke-width="1.4"/>
  <path d="M0,470 C260,420 520,445 760,480 C960,505 1100,470 1200,455 L1200,520 L0,520 Z" fill="url(#hbW4)" opacity=".7"/>
  <path d="M0,470 C260,420 520,445 760,480 C960,505 1100,470 1200,455" fill="none" stroke="#e2ecff" stroke-opacity=".35" stroke-width="1.2"/>
</svg>`;
function renderHero(){
  const el = $('#hero'), keys = monthKeys();
  if(!keys.length){ el.innerHTML = HERO_BG + `<div class="hero-label">아파트 관리비 총액</div><div class="hero-total"><span class="num">0</span><span class="won">원</span></div><div class="hero-meta">오른쪽 위 ‘영수증 등록’으로 시작하세요.</div>`; return; }
  const idx = keys.indexOf(cur), latest = keys[keys.length-1];
  const sm = summary(cur), pm = summary(shift(cur,-1)), ym = summary(shift(cur,-12));
  const {y,m} = pk(cur);
  const tiles = GROUPS.map(G => `<div class="htile"><div class="k"><i style="background:var(--${G.k})"></i>${G.n}</div><div class="v">${fmt(sm.g[G.k])}<small>원</small></div></div>`).join('');
  el.innerHTML = HERO_BG + `
    <div class="hero-top">
      <span class="hero-label">아파트 관리비 총액</span>
      <div class="mpill">
        <button class="nav" data-nav="-1" ${idx<=0?'disabled':''} aria-label="이전 달">‹</button>
        <span>${y}.${String(m).padStart(2,'0')}월분</span>
        <button class="nav" data-nav="1" ${idx>=keys.length-1?'disabled':''} aria-label="다음 달">›</button>
      </div>
    </div>
    <div class="hero-total"><span class="num">${fmt(sm.total)}</span><span class="won">원</span></div>
    <div class="hero-sub">
      <span>전월 대비 ${deltaHTML(sm.total, pm&&pm.total)}</span>
      <span>전년 대비 ${deltaHTML(sm.total, ym&&ym.total)}</span>
    </div>
    <div class="hero-meta">${label(shift(cur,1))} 부과${cur===latest?' · 최근 등록':''}</div>
    <div class="htiles">${tiles}</div>
    <div class="hero-actions">
      ${S.months[cur].img ? '<button class="btn sm" id="heroImg">영수증 보기</button>' : ''}
      <button class="btn sm" id="heroEdit">이 달 수정</button>
    </div>`;
  el.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { const k = keys[idx + Number(b.dataset.nav)]; if(k) setCur(k); });
  $('#heroEdit').onclick = () => openEditor(cur);
  const hi = $('#heroImg'); if(hi) hi.onclick = async () => { hi.disabled = true; const d = await getImage(cur); hi.disabled = false; d ? openViewer(d) : toast('이미지를 찾을 수 없습니다'); };
}

/* ---------- status table ---------- */
function renderStatus(){
  const el = $('#statusCard');
  if(!cur){ el.innerHTML = '<h3>관리비 현황</h3><p class="sub">데이터 없음</p>'; return; }
  const p = shift(cur,-1), y = shift(cur,-12);
  const sm = summary(cur), pm = summary(p), ym = summary(y);
  const extra = Object.keys(S.months[cur].vals).filter(n => !S.items.some(i=>i.name===n));
  const all = S.items.map(i=>i.name).concat(extra);
  let rows = '';
  GROUPS.forEach((G,gi) => {
    rows += `<tr class="grp" style="--gsoft:var(--${G.k}-soft)"><td><span class="dot" style="background:var(--${G.k})"></span>${G.n}</td><td>${fmt(sm.g[G.k])}</td>${dcell(sm.g[G.k], pm&&pm.g[G.k])}${dcell(sm.g[G.k], ym&&ym.g[G.k])}</tr>`;
    all.filter(n => groupOf(n)===G.k).forEach(n => {
      const c = val(cur,n), a = val(p,n), b = val(y,n);
      if(!c && !a && !b) return;
      rows += `<tr class="it"><td>${esc(n)}</td><td class="v">${fmt(c)}</td>${dcell(c, a)}${dcell(c, b)}</tr>`;
    });
    rows += '<tr class="gap"><td colspan="4"></td></tr>';
  });
  rows += `<tr class="tot"><td>합계</td><td>${fmt(sm.total)}</td>${dcell(sm.total, pm&&pm.total)}${dcell(sm.total, ym&&ym.total)}</tr>`;
  el.innerHTML = `<div class="card-head"><h3>${shortLabel(cur)} 관리비 현황</h3><span class="sub">단위: 원 · 증가 <span style="color:var(--up)">+</span> / 감소 <span style="color:var(--down)">−</span></span></div>
    <table class="tbl"><thead><tr><th>항목</th><th>당월</th><th>전월대비<br><span style="font-weight:500">${shortLabel(p)}</span></th><th>전년동월<br><span style="font-weight:500">${shortLabel(y)}</span></th></tr></thead><tbody>${rows}</tbody></table>`;
}

/* ---------- charts ---------- */
const yearColor = y => { const ys = years(); return `var(--yr${Math.min(3, Math.max(0, ys[ys.length-1] - y))})`; };
function years(){ return [...new Set(monthKeys().map(k=>pk(k).y))].sort((a,b)=>a-b); }
function niceStep(range, n){ const raw = range/n, p = Math.pow(10, Math.floor(Math.log10(raw))), r = raw/p; return (r<=1?1:r<=2?2:r<=2.5?2.5:r<=5?5:10)*p; }
function renderTabs(){
  const ys = years();
  if(!ys.includes(tab)) tab = ys[ys.length-1] || null;
  $('#tabs').innerHTML = ys.slice().reverse().map(y => `<button role="tab" data-t="${y}" class="${tab===y?'on':''}">${y}</button>`).join('');
  $('#tabs').querySelectorAll('button').forEach(b => b.onclick = () => { tab = Number(b.dataset.t); renderTabs(); renderChart(); });
}
function renderChart(){ if(tab != null) drawBars(tab); else { $('#chart').innerHTML = '<p class="sub">등록된 내역이 없습니다.</p>'; $('#legend').innerHTML = ''; $('#stats').innerHTML = ''; } }
function rpath(x, yt, w, h, r){
  r = Math.min(r, h, w/2); const yb = yt + h;
  return `M${x},${yb}V${yt+r}Q${x},${yt} ${x+r},${yt}H${x+w-r}Q${x+w},${yt} ${x+w},${yt+r}V${yb}Z`;
}
function tipPos(tip, wrap, px, py){
  tip.style.display = 'block';
  const W = wrap.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = px + 14; if(left + tw > W) left = px - tw - 14; if(left < 0) left = Math.max(0, Math.min(W - tw, px - tw/2));
  let top = py - th/2; top = Math.max(-10, Math.min(top, wrap.clientHeight - th));
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}
function bindHover(svg, wrap, tip, pick, show, clear){
  let lastI = -1;
  const move = e => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const sx = r.width ? svg.viewBox.baseVal.width / r.width : 1; // 화면 크기가 바뀌는 중에도 정확히 고르도록
    const i = pick(x * sx);
    if(i == null){ if(e.pointerType==='mouse'){ tip.style.display='none'; clear(); lastI=-1; } return; }
    if(i !== lastI){ lastI = i; if(!show(i)){ tip.style.display='none'; return; } }
    if(tip.style.display !== 'none' || i===lastI) tipPos(tip, wrap, x, y);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', e => { if(e.pointerType==='mouse'){ tip.style.display='none'; clear(); lastI=-1; } });
}
function drawBars(year){
  const wrap = $('#chart'), W = Math.max(280, wrap.clientWidth), H = W < 520 ? 250 : 310;
  const M = {l:40, r:6, t:14, b:26}, pw = W-M.l-M.r, ph = H-M.t-M.b;
  const totals = monthKeys().map(k => summary(k).total);
  const maxV = Math.max(...totals, 1), step = niceStep(maxV, 4), top = Math.ceil(maxV/step)*step;
  const Y = v => M.t + ph - v/top*ph, slot = pw/12, bw = Math.min(30, slot*.62), gap = 2;
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="${year}년 월별 관리비 누적 막대 차트">`;
  for(let v=0; v<=top+1; v+=step) s += `<line class="${v?'grid':'base'}" x1="${M.l}" x2="${W-M.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${M.l-6}" y="${Y(v)+4}" text-anchor="end">${man(v)}</text>`;
  const sel = pk(cur||'0-0');
  for(let i=0;i<12;i++){
    const k = mk(year, i+1), cx = M.l + slot*i + slot/2, isCur = k===cur;
    if(isCur) s += `<rect x="${cx-slot/2+1}" y="${M.t}" width="${slot-2}" height="${ph}" rx="8" fill="var(--accent-soft)" opacity=".7"/>`;
    s += `<text class="ax ${isCur?'cur':''}" x="${cx}" y="${H-8}" text-anchor="middle">${i+1}${W<420?'':'월'}</text>`;
    const sm = summary(k); if(!sm) continue;
    const segs = STACK.map(g => [g, sm.g[g]]).filter(([,v]) => v > 0);
    let acc = 0; s += `<g class="bar" data-i="${i}">`;
    segs.forEach(([g,v], j) => {
      const yb = Y(acc), yt = Y(acc+v); acc += v;
      const last = j === segs.length-1, h = Math.max(0, yb - yt - (j ? gap : 0));
      const x = cx - bw/2;
      s += last ? `<path class="seg" d="${rpath(x, yt, bw, h, 4)}" fill="var(--${g})"/>` : `<rect class="seg" x="${x}" y="${yt}" width="${bw}" height="${h}" fill="var(--${g})"/>`;
      if(j && h > 0){} // gap handled by height
    });
    s += `</g>`;
  }
  s += `</svg><div class="tip"></div>`;
  wrap.innerHTML = s;
  const svg = wrap.querySelector('svg'), tip = wrap.querySelector('.tip');
  bindHover(svg, wrap, tip,
    x => { const i = Math.floor((x - M.l)/slot); return i>=0 && i<12 ? i : null; },
    i => {
      const k = mk(year, i+1), sm = summary(k);
      svg.querySelectorAll('.bar').forEach(b => b.classList.toggle('dim', Number(b.dataset.i)!==i));
      if(!sm) return false;
      const pm = summary(shift(k,-1)), ym = summary(shift(k,-12));
      tip.innerHTML = `<b>${label(k)}분</b>` + GROUPS.map(G => `<div class="r"><span><i style="background:var(--${G.k})"></i>${G.n}</span><em>${fmt(sm.g[G.k])}</em></div>`).join('') +
        `<div class="r t"><span>합계</span><span>${fmt(sm.total)}원</span></div>` +
        `<div class="r"><span>전월 대비</span>${deltaHTML(sm.total, pm&&pm.total, true)}</div>` +
        `<div class="r"><span>전년 동월</span>${deltaHTML(sm.total, ym&&ym.total, true)}</div>`;
      return true;
    },
    () => svg.querySelectorAll('.bar').forEach(b => b.classList.remove('dim'))
  );
  $('#legend').innerHTML = STACK.slice().reverse().map(g => `<span><i style="background:var(--${g})"></i>${GN[g].n}</span>`).join('');
  const ks = monthKeys().filter(k => pk(k).y===year), sum = ks.reduce((a,k)=>a+summary(k).total,0);
  const hy = ks.length ? ks.reduce((a,k)=>{ const t=summary(k).total; return t>a.t?{k,t}:a; },{t:-1}) : null;
  $('#stats').innerHTML = ks.length ? `<span>${year}년 누계 <b>${fmt(sum)}원</b></span><span>월평균 <b>${fmt(sum/ks.length)}원</b> (${ks.length}개월)</span><span>최고 <b>${pk(hy.k).m}월 ${fmt(hy.t)}원</b></span>` : '';
}
function drawLines(o){
  o = o || {wrap: $('#chart'), legend: $('#legend'), stats: $('#stats')};
  const wrap = o.wrap, W = Math.max(280, wrap.clientWidth), H = W < 520 ? (o.labels ? 280 : 250) : (o.labels ? 340 : 310);
  const narrow = W < 560;
  const ys = years(), M = {l:40, r:o.labels?14:42, t:o.labels?28:14, b:26}, pw = W-M.l-M.r, ph = H-M.t-M.b;
  const data = ys.map(y => ({y, v: Array.from({length:12}, (_,i) => { const s = summary(mk(y,i+1)); return s ? s.total : null; })}));
  const flat = data.flatMap(d => d.v).filter(v => v != null);
  const mx = Math.max(...flat, 1), mn = Math.min(...flat, 0);
  let lo, hi, step;
  if(o.area){ step = niceStep(mx, 4); if(mx/(step/2) <= 8) step /= 2; lo = 0; hi = Math.ceil(mx*1.08/step)*step; }
  else { step = niceStep(mx - mn*0.8 || mx, 4); lo = Math.max(0, Math.floor(mn*0.9/step)*step); hi = Math.ceil(mx/step)*step; }
  const X = i => M.l + 8 + (pw-16)*i/11, Y = v => M.t + ph - (v-lo)/(hi-lo)*ph;
  const latestY = ys[ys.length-1];
  const segs = d => { const out = []; let cur = null; d.v.forEach((v,i) => { if(v==null){ cur = null; return; } if(!cur){ cur = []; out.push(cur); } cur.push(i); }); return out; };
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="연도별 월 관리비 비교 차트">`;
  for(let v=lo; v<=hi+1; v+=step) s += `<line class="${v===lo?'base':'grid'}" x1="${M.l}" x2="${W-M.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${M.l-6}" y="${Y(v)+4}" text-anchor="end">${man(v)}</text>`;
  for(let i=0;i<12;i++) s += `<text class="ax" x="${X(i)}" y="${H-8}" text-anchor="middle">${i+1}${W<420?'':'월'}</text>`;
  if(o.area){
    data.slice().reverse().forEach(d => {
      const c = yearColor(d.y).replace(')', 'a)');
      segs(d).forEach(idx => {
        const p = idx.map((i,j) => `${j?'L':'M'}${X(i).toFixed(1)},${Y(d.v[i]).toFixed(1)}`).join('');
        s += `<path d="${p}L${X(idx[idx.length-1]).toFixed(1)},${Y(lo)}L${X(idx[0]).toFixed(1)},${Y(lo)}Z" fill="${c}"/>`;
      });
    });
  }
  s += `<line class="xh" data-xh y1="${M.t}" y2="${M.t+ph}" x1="-10" x2="-10"/>`;
  data.forEach(d => {
    const c = yearColor(d.y), w = d.y===latestY ? (o.area?3:2.5) : 2;
    segs(d).forEach(idx => {
      const p = idx.map((i,j) => `${j?'L':'M'}${X(i).toFixed(1)},${Y(d.v[i]).toFixed(1)}`).join('');
      s += `<path d="${p}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
    });
  });
  data.forEach(d => {
    const c = yearColor(d.y), r0 = d.y===latestY && o.area ? 4.5 : 3.5;
    d.v.forEach((v,i) => { if(v!=null) s += `<circle class="pt" data-i="${i}" data-r="${r0}" cx="${X(i)}" cy="${Y(v)}" r="${r0}" fill="${c}" stroke="var(--surface)" stroke-width="2"/>`; });
    if(!o.labels){ let li = -1; d.v.forEach((v,i)=>{ if(v!=null) li=i; }); if(li>=0) s += `<text class="lbl" x="${X(li)+8}" y="${Y(d.v[li])+4}">${d.y}</text>`; }
  });
  if(o.labels){
    const d = data[data.length-1], placed = [], cw = narrow ? 5.6 : 6.4;
    d.v.forEach((v,i) => { if(v==null) return;
      const others = data.slice(0,-1).map(e => e.v[i]).filter(x => x!=null);
      const below = others.length && others.every(x => x > v) && Y(v) + 18 < M.t + ph;
      const t = narrow ? (v/10000).toFixed(1) : fmt(v);
      const w = t.length*cw + 4; let y = below ? Y(v)+17 : Y(v)-9;
      const hit = yy => placed.some(b => Math.abs(b.x - X(i)) < (b.w + w)/2 && Math.abs(b.y - yy) < 13);
      const tries = below ? [y, y+12] : [y, y-12, y-24];
      y = tries.find(t => !hit(t) && t > 10);
      if(y == null) return;
      placed.push({x:X(i), y, w});
      s += `<text class="vlbl${narrow?' sm':''}" x="${X(i)}" y="${y}" text-anchor="middle">${t}</text>`;
    });
  }
  s += `</svg><div class="tip"></div>`;
  wrap.innerHTML = s;
  const svg = wrap.querySelector('svg'), tip = wrap.querySelector('.tip'), xh = svg.querySelector('[data-xh]');
  const pickI = x => { const i = Math.round((x - M.l - 8)/((pw-16)/11)); return i>=0 && i<12 ? i : null; };
  bindHover(svg, wrap, tip, pickI,
    i => {
      xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.classList.add('on');
      svg.querySelectorAll('.pt').forEach(p => p.setAttribute('r', Number(p.dataset.i)===i ? Number(p.dataset.r)+2 : p.dataset.r));
      const rows = data.slice().reverse().filter(d => d.v[i]!=null);
      if(!rows.length) return false;
      tip.innerHTML = `<b>${i+1}월분 관리비</b>` + rows.map(d => {
        const prev = data.find(e => e.y===d.y-1);
        return `<div class="r"><span><i style="background:${yearColor(d.y)}"></i>${d.y}년</span><em>${fmt(d.v[i])}</em></div>` +
          (prev && prev.v[i]!=null ? `<div class="r" style="padding-left:16px;font-size:11.5px"><span>전년 대비</span>${deltaHTML(d.v[i], prev.v[i], true)}</div>` : '');
      }).join('') + (o.pick ? `<div class="r" style="color:var(--text3);font-size:11px;margin-top:4px">점을 누르면 해당 월로 이동</div>` : '');
      return true;
    },
    () => { xh.classList.remove('on'); svg.querySelectorAll('.pt').forEach(p => p.setAttribute('r', p.dataset.r)); }
  );
  if(o.pick) svg.addEventListener('click', e => {
    const r = svg.getBoundingClientRect(), sx = r.width ? svg.viewBox.baseVal.width / r.width : 1, sy = r.height ? svg.viewBox.baseVal.height / r.height : 1;
    const i = pickI((e.clientX - r.left) * sx), py = (e.clientY - r.top) * sy;
    if(i == null) return;
    const c = data.filter(d => d.v[i]!=null).sort((a,b) => Math.abs(Y(a.v[i])-py) - Math.abs(Y(b.v[i])-py))[0];
    if(c && Math.abs(Y(c.v[i]) - py) < 28){ setCur(mk(c.y, i+1)); window.scrollTo({top:0, behavior:'smooth'}); }
  });
  if(o.legend) o.legend.innerHTML = ys.map(y => `<span><i class="ln" style="background:${yearColor(y)}"></i>${y}년</span>`).join('');
  if(o.stats) o.stats.innerHTML = ys.slice().reverse().map(y => { const ks = monthKeys().filter(k=>pk(k).y===y), t = ks.reduce((a,k)=>a+summary(k).total,0); return `<span>${y}년 월평균 <b>${fmt(t/ks.length)}원</b> <span class="sub">(${ks.length}개월)</span></span>`; }).join('');
}

/* ---------- year compare (area) ---------- */
function renderCompare(){
  if(!monthKeys().length){ $('#cmpChart').innerHTML = '<p class="sub">등록된 내역이 없습니다.</p>'; $('#cmpLegend').innerHTML = ''; return; }
  drawLines({wrap: $('#cmpChart'), legend: $('#cmpLegend'), area: true, labels: true, pick: true});
}

function setCur(k){ cur = k; tab = pk(k).y; renderAll(); }
function renderAll(){
  const keys = monthKeys();
  if(!cur || !S.months[cur]) cur = keys[keys.length-1] || null;
  $('#appTitle').textContent = S.title || '우리집 아파트 관리비';
  const sub = document.querySelector('.brand small'); if(sub) sub.textContent = VIEW ? '보기 전용 · 최신 등록 자료' : '월별 관리비 기록 · 비교';
  document.title = S.title || '우리집 관리비';
  renderHero(); renderStatus(); renderTabs(); renderChart(); renderCompare();
}

/* ---------- editor ---------- */
const ALIASES = {
  '장기수선충당금':['장기수선충당금','장기수선충당','장충금'],
  '세대전기료':['세대전기료','세대전기','전기'],
  '공동전기료':['공동전기료','공용전기료'],
  '승강기전기료':['승강기전기료','승강기전기','엘리베이터전기료'],
  '난방급탕전기료':['난방급탕전기료','난방급탕전기'],
  '세대수도료':['세대수도료','세대수도','수도'],
  '공동수도료차감':['공동수도료차감','공동수도차감'],
  '세대난방비':['세대난방비','세대난방','난방'],
  '공동난방비':['공동난방비','공동난방/열손실','공동난방','공용난방비'],
  '온수사용료':['온수사용료','온수','급탕비'],
  '건물보험료':['건물보험료','화재보험료'],
  '가요이용료':['가요이용료','음악저작권료','저작권료'],
  '홈네트워크유지비':['홈네트워크유지비','홈네트워크'],
  'TV수신료':['TV수신료','티비수신료','수신료'],
  '대표회의운영비':['대표회의운영비','입주자대표회의운영비','입대의운영비'],
  '선거관리운영비':['선거관리운영비','선관위운영비'],
  '헬스장이용료':['헬스장이용료','헬스장','피트니스이용료'],
};
let ED = null;
function parseNum(str, name){
  let s = String(str).replace(/[,\s원]/g,'').replace(/^[−△▲]/,'-');
  if(s===''||s==='-') return 0;
  let n = parseInt(s, 10); if(isNaN(n)) return 0;
  if(/차감/.test(name||'') && n > 0) n = -n;
  return n;
}
function edItems(){
  const names = S.items.map(i => ({name:i.name, group:i.group}));
  const known = new Set(names.map(i=>i.name));
  const vals = (S.months[ED.orig] || {}).vals || {};
  Object.keys(vals).forEach(n => { if(!known.has(n)){ names.push({name:n, group:groupOf(n)}); known.add(n); } });
  ED.extra.forEach(it => { if(!known.has(it.name)){ names.push(it); known.add(it.name); } });
  return names;
}
function activeSet(){
  const keys = monthKeys().slice(-12), act = new Set();
  keys.forEach(k => Object.entries(S.months[k].vals).forEach(([n,v]) => { if(v && !/^기타조정/.test(n)) act.add(n); }));
  ED.extra.forEach(i => act.add(i.name));
  return act;
}
function renderEdGroups(values, placeholders){
  const items = edItems(), act = activeSet();
  Object.keys(values).forEach(n => { if(values[n]) act.add(n); });
  $('#edGroups').innerHTML = GROUPS.map(G => {
    const rows = items.filter(i => i.group===G.k).map(i => {
      const v = values[i.name], ph = placeholders[i.name];
      return `<label class="erow ${act.has(i.name)?'':'inactive'}"><span title="${esc(i.name)}">${esc(i.name)}</span><input class="inp" data-n="${esc(i.name)}" data-g="${G.k}" inputmode="${/차감/.test(i.name)?'numeric':'numeric'}" value="${v?fmt(v):''}" placeholder="${ph?fmt(ph):'0'}" autocomplete="off"></label>`;
    }).join('');
    return `<div class="panel" style="border-left:4px solid var(--${G.k})"><h4><span class="gicon" style="background:var(--${G.k}-soft);width:24px;height:24px;font-size:13px">${G.icon}</span>${G.n}<span class="st"><b data-st="${G.k}">0</b>원</span></h4><div class="egrid">${rows || '<span class="sub">항목 없음</span>'}</div></div>`;
  }).join('');
  $('#edGroups').querySelectorAll('input').forEach(inp => {
    inp.addEventListener('input', () => { inp.closest('.erow').classList.remove('hit'); recalc(); });
    inp.addEventListener('blur', () => { const n = parseNum(inp.value, inp.dataset.n); inp.value = n ? fmt(n) : ''; recalc(); });
  });
  recalc();
}
function edValues(){
  const o = {};
  $('#edGroups').querySelectorAll('input').forEach(inp => { const n = parseNum(inp.value, inp.dataset.n); if(n) o[inp.dataset.n] = n; });
  return o;
}
function recalc(){
  const st = {gen:0,heat:0,elec:0,water:0};
  $('#edGroups').querySelectorAll('input').forEach(inp => st[inp.dataset.g] += parseNum(inp.value, inp.dataset.n));
  let t = 0; for(const g in st){ t += st[g]; const e = $(`[data-st="${g}"]`); if(e) e.textContent = fmt(st[g]); }
  $('#edSum').textContent = fmt(t);
  const r = parseNum($('#edReceipt').value);
  const m = $('#edMatch');
  if(!r){ m.textContent = ''; m.className = 'sub'; }
  else if(r === t){ m.textContent = '✓ 일치'; m.className = 'sub ok'; }
  else { m.textContent = `차이 ${t-r>0?'+':''}${fmt(t-r)}`; m.className = 'sub warn'; m.style.marginTop = 0; }
}
function edKey(){ return mk($('#edYear').value, $('#edMonth').value); }
function edMonthChanged(){
  const k = edKey();
  $('#edBill').textContent = `→ ${label(shift(k,1))} 부과`;
  $('#edExist').hidden = !(S.months[k] && k !== ED.orig);
}
function setThumb(d){
  ED.img = d;
  $('#edThumb').hidden = !d;
  if(d) $('#edImg').src = d; else $('#edImg').removeAttribute('src');
  updateAIBtn(false);
}
async function openEditor(k){
  const keys = monthKeys();
  const isNew = !k;
  const key = k || (keys.length ? shift(keys[keys.length-1], 1) : (() => { const d = new Date(); return mk(d.getFullYear(), d.getMonth()+1); })());
  ED = {orig: isNew ? null : k, img: null, imgChanged: false, extra: []};
  const {y,m} = pk(key), nowY = new Date().getFullYear();
  let yo = ''; for(let i = Math.min(2015, y); i <= Math.max(nowY+1, y); i++) yo += `<option ${i===y?'selected':''}>${i}</option>`;
  $('#edYear').innerHTML = yo;
  $('#edMonth').innerHTML = Array.from({length:12}, (_,i) => `<option value="${i+1}" ${i+1===m?'selected':''}>${i+1}월</option>`).join('');
  $('#edTitle').textContent = isNew ? '관리비 영수증 등록' : `${label(k)}분 수정`;
  $('#edDelete').hidden = isNew;
  $('#edText').value = ''; $('#edParseMsg').textContent = ''; $('#edAIMsg').textContent = '';
  $('#edReceipt').value = !isNew && S.months[k].receipt ? fmt(S.months[k].receipt) : '';
  $('#edShowAll').checked = false; $('#edRight').classList.remove('show-all');
  $('#newGroup').innerHTML = GROUPS.map(G => `<option value="${G.k}">${G.n}</option>`).join('');
  setThumb(null);
  const prev = S.months[shift(key,-1)] || S.months[keys[keys.length-1]] || {vals:{}};
  renderEdGroups(isNew ? {} : {...S.months[k].vals}, prev.vals);
  edMonthChanged();
  $('#editor').classList.add('open'); document.body.style.overflow = 'hidden';
  if(!isNew && S.months[k].img){ const d = await getImage(k); if(d && ED && ED.orig===k) setThumb(d); }
}
function closeEditor(){ $('#editor').classList.remove('open'); document.body.style.overflow = ''; ED = null; }
function compressImage(file){
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const max = 1800, sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth*sc); c.height = Math.round(img.naturalHeight*sc);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', .82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 읽을 수 없습니다 (JPG/PNG 권장)')); };
    img.src = url;
  });
}
async function handleFile(file){
  if(!file || !ED) return;
  if(!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(file.name)) return toast('이미지 파일을 선택하세요');
  try {
    setThumb(await compressImage(file)); ED.imgChanged = true;
    const c = aiCfg();
    if(c.key && c.auto !== false) runAI(); else toast(c.key ? '이미지를 불러왔습니다. ‘AI로 인식’을 누르세요.' : '이미지를 불러왔습니다. AI 인식은 메뉴 › AI 인식 설정에서 키를 넣으면 사용할 수 있습니다.');
  }
  catch(e){ toast(e.message); }
}
function parseReceiptText(txt){
  const t = txt.replace(/[ \t 　]/g,'').replace(/，/g,',');
  const cands = [];
  edItems().forEach(it => { new Set([it.name, ...(ALIASES[it.name]||[])]).forEach(a => cands.push([a.replace(/\s/g,''), it.name])); });
  cands.sort((a,b) => b[0].length - a[0].length);
  const used = new Uint8Array(t.length), found = {};
  for(const [alias, name] of cands){
    if(found[name] != null || !alias) continue;
    let from = 0, idx;
    while((idx = t.indexOf(alias, from)) >= 0){
      let free = true; for(let i=idx;i<idx+alias.length;i++) if(used[i]){ free=false; break; }
      if(free) break; from = idx + 1;
    }
    if(idx < 0) continue;
    const rest = t.slice(idx + alias.length, idx + alias.length + 40);
    const m = rest.match(/^[^\d\-−△]{0,16}?(?:\d+(?:\.\d+)?(?:kwh|mwh|㎥|m³|m3|m2|㎡|m|톤)[^\d\-−△]{0,6}?)?([\-−△]?)(\d{1,3}(?:,\d{3})+|\d+)/i);
    for(let i=idx;i<idx+alias.length;i++) used[i] = 1;
    if(!m) continue;
    let n = parseInt(m[2].replace(/,/g,''), 10);
    if(m[1]) n = -n;
    if(/차감/.test(name) && n > 0) n = -n;
    found[name] = n;
  }
  const tm = t.match(/(당월부과액|당월부과금액|부과금액|납기내금액|납기내|당월관리비|합계금액)[^\d]{0,10}(\d{1,3}(?:,\d{3})+|\d+)/);
  const mm = t.match(/(20\d{2})년(\d{1,2})월분/);
  const month = mm && +mm[2] >= 1 && +mm[2] <= 12 ? {y:+mm[1], m:+mm[2]} : null;
  return {found, total: tm ? parseInt(tm[2].replace(/,/g,''),10) : null, month};
}
async function saveEditor(){
  const key = edKey(), vals = edValues();
  if(!Object.keys(vals).length) return toast('금액을 하나 이상 입력하세요');
  if(S.months[key] && key !== ED.orig && !confirm(`${label(key)}분이 이미 있습니다. 덮어쓸까요?`)) return;
  ED.extra.forEach(it => { if(!S.items.some(i => i.name===it.name) && vals[it.name]) S.items.push(it); });
  Object.keys(vals).forEach(n => { if(!S.items.some(i=>i.name===n)) S.items.push({name:n, group:groupOf(n)}); });
  const orig = ED.orig, hadImg = orig && S.months[orig] && S.months[orig].img;
  let img = ED.img;
  try {
    if(ED.imgChanged || (orig && orig !== key)){
      if(!ED.imgChanged && hadImg) img = img || await IDB.get(orig);
      if(img) await IDB.put(key, img); else await IDB.del(key);
      if(orig && orig !== key) await IDB.del(orig);
    } else if(S.months[key] && !orig){ await IDB.del(key); img = null; }
    else if(orig === key) img = img || hadImg;
  } catch(e){ toast('이미지 저장 실패: ' + e.message); img = hadImg ? img : null; }
  const prevImgv = orig && S.months[orig] ? S.months[orig].imgv : undefined;
  if(orig && orig !== key){ delete S.months[orig]; tombstone(orig); }
  if(S.deleted) delete S.deleted[key];
  const receipt = parseNum($('#edReceipt').value);
  const imgv = img ? (ED.imgChanged ? stamp() : (prevImgv || stamp())) : undefined;
  S.months[key] = {vals, img: !!img, updated: stamp(), ...(imgv ? {imgv} : {}), ...(receipt ? {receipt} : {})};
  if(save()){ closeEditor(); setCur(key); toast(`${label(key)}분 관리비를 저장했습니다`); }
}

/* ---------- Gemini AI recognition ---------- */
const AIK = 'aptfee.gemini';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const aiCfg = () => { try { return JSON.parse(localStorage.getItem(AIK)) || {}; } catch(e){ return {}; } };
const AI_SCHEMA = {
  type:'OBJECT',
  properties:{
    month:{type:'STRING', nullable:true, description:'관리비 귀속월 YYYY-MM'},
    total:{type:'INTEGER', nullable:true, description:'당월부과액(납기내 금액)'},
    items:{type:'ARRAY', items:{type:'OBJECT', properties:{
      label:{type:'STRING'}, name:{type:'STRING'}, amount:{type:'INTEGER'},
      group:{type:'STRING', enum:['gen','elec','water','heat']}
    }, required:['name','amount','group']}}
  },
  required:['items']
};
function aiPrompt(){
  const std = S.items.filter(i => !/^기타조정/.test(i.name)).map(i => `${i.name}:${i.group}`).join(', ');
  return `당신은 한국 아파트 관리비 납입영수증 판독기입니다. 이미지의 항목별 부과 금액을 읽어 지정된 JSON으로만 답하세요.
규칙:
- month: 영수증의 "YYYY년 MM월분"을 "YYYY-MM"로. 없으면 null.
- total: 당월부과액(납기내 금액), 원 단위 정수. 없으면 null.
- items: 영수증에 금액이 인쇄된 모든 부과 항목. 각 항목은 {label: 영수증 표기 그대로, name: 아래 표준 항목 중 같은 뜻의 이름(없으면 label에서 사용량·단위를 뺀 이름), amount: 원 단위 정수(차감·할인은 음수), group}.
- 212Kwh, 10㎥, 0.41Mwh 같은 사용량은 금액이 아닙니다. 금액만 읽으세요.
- 미납액, 미납연체료, 납기후 금액, 면적(㎡), 전화번호, 날짜는 items에 넣지 마세요. 금액이 비어 있는 항목도 제외.
- 표준 항목(이름:그룹): ${std}
- 표기 예: "전기 212Kwh"→세대전기료, "승강기전기"→승강기전기료, "수도 10㎥"→세대수도료, "난방 0.41Mwh"→세대난방비, "공동난방/열손실"→공동난방비, "온수 3㎥"→온수사용료.
- group: 전기 관련은 elec, 수도·하수도·물이용은 water, 난방·급탕·온수·열요금은 heat, 그 밖은 gen.
- 숫자는 쉼표 없이 정수로. 읽기 어려운 숫자도 가장 가능성 높은 값으로.`;
}
async function geminiFetch(path, key, body, signal){
  let res;
  try {
    res = await fetch(`${GEMINI}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign({'x-goog-api-key': key}, body ? {'Content-Type':'application/json'} : {}),
      body: body ? JSON.stringify(body) : undefined, signal
    });
  } catch(e){
    throw new Error(e.name === 'AbortError' ? '응답 시간이 초과되었습니다. 다시 시도하세요.' : 'Gemini에 연결하지 못했습니다. 인터넷 연결을 확인하세요.');
  }
  const j = await res.json().catch(() => ({}));
  if(!res.ok){
    const m = (j.error && j.error.message) || res.statusText || String(res.status);
    if((res.status === 400 || res.status === 403) && /api key|API_KEY|permission/i.test(m)) throw new Error('API 키가 올바르지 않습니다. 설정을 확인하세요.');
    if(res.status === 429) throw new Error('Gemini 사용 한도를 넘었습니다. 잠시 후 다시 시도하세요.');
    if(res.status === 404 || (res.status === 400 && /model/i.test(m) && /not found|not supported|unsupported|deprecated|no longer/i.test(m))){ const e = new Error('선택한 모델을 사용할 수 없습니다. 설정에서 모델을 다시 선택하세요.'); e.code = 'model'; throw e; }
    if(res.status >= 500) throw new Error('Gemini 서버가 혼잡합니다. 잠시 후 다시 시도하세요.');
    throw new Error('Gemini 오류: ' + m);
  }
  return j;
}
async function geminiRecognize(dataUrl, c){
  const model = (c.model || DEFAULT_MODEL).replace(/^models\//, '');
  const comma = dataUrl.indexOf(',');
  const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/jpeg';
  const body = {
    contents: [{role:'user', parts:[{inline_data:{mime_type:mime, data:dataUrl.slice(comma+1)}}, {text: aiPrompt()}]}],
    generationConfig: {temperature:0, responseMimeType:'application/json', responseSchema: AI_SCHEMA}
  };
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 120000);
  try {
    const j = await geminiFetch(`models/${encodeURIComponent(model)}:generateContent`, c.key, body, ctl.signal);
    const cand = j.candidates && j.candidates[0];
    const text = cand && cand.content ? (cand.content.parts || []).map(p => p.text || '').join('') : '';
    if(!text) throw new Error('인식 결과가 비어 있습니다' + (j.promptFeedback && j.promptFeedback.blockReason ? ` (${j.promptFeedback.blockReason})` : ''));
    try { return JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); }
    catch(e){ throw new Error('인식 결과를 해석하지 못했습니다. 다시 시도하세요.'); }
  } finally { clearTimeout(to); }
}
async function listModels(key){
  const j = await geminiFetch('models?pageSize=200', key);
  return (j.models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name) && !/embed|tts|image|live|audio|learnlm|aqa|robotics|computer/i.test(m.name))
    .map(m => ({id: m.name.replace(/^models\//, ''), label: m.displayName || m.name.replace(/^models\//, '')}));
}
function pickDefaultModel(list, saved){
  if(saved && list.some(m => m.id === saved)) return saved;
  const byVer = (a,b) => b.id.localeCompare(a.id, 'en', {numeric:true});
  const tiers = [
    m => /flash/.test(m.id) && !/lite|preview|exp|latest|\d{3,}$/.test(m.id),
    m => /flash-latest$/.test(m.id),
    m => /flash/.test(m.id) && !/lite|exp/.test(m.id),
    m => /flash/.test(m.id),
    m => /pro/.test(m.id) && !/exp/.test(m.id),
  ];
  for(const t of tiers){ const f = list.filter(t).sort(byVer); if(f.length) return f[0].id; }
  return (list[0] || {id: DEFAULT_MODEL}).id;
}
function canonicalName(name){
  const n = String(name).replace(/\s/g, '').toLowerCase();
  const all = edItems().map(i => i.name);
  for(const k of all) if(k.replace(/\s/g,'').toLowerCase() === n) return k;
  for(const [k, al] of Object.entries(ALIASES)) if(al.some(a => a.replace(/\s/g,'').toLowerCase() === n)) return k;
  return null;
}
function placeholdersFor(key){
  const keys = monthKeys();
  const prev = S.months[shift(key,-1)] || S.months[keys.filter(x => x < key).pop()] || S.months[keys[keys.length-1]] || {vals:{}};
  return prev.vals;
}
function updateAIBtn(busy){
  const b = $('#edAI'); if(!b || !ED) return;
  const c = aiCfg();
  b.disabled = !!busy || !ED.img;
  b.textContent = busy ? '인식 중…' : (c.key ? '✨ AI로 인식' : '✨ AI로 인식 (키 설정 필요)');
}
async function runAI(){
  const c = aiCfg();
  if(!c.key){ openAISettings(); return; }
  if(!ED || !ED.img) return toast('먼저 영수증 이미지를 선택하세요');
  const my = ED, msg = $('#edAIMsg');
  updateAIBtn(true); msg.className = 'sub'; msg.textContent = 'Gemini가 영수증을 읽고 있습니다…';
  try {
    let r;
    try { r = await geminiRecognize(ED.img, c); }
    catch(e){
      if(e.code !== 'model') throw e;
      // 모델이 없거나 종료된 경우: 사용 가능한 모델을 받아 자동으로 바꾼 뒤 한 번 더 시도
      msg.textContent = '모델을 사용할 수 없어 다른 모델로 다시 시도합니다…';
      const list = await listModels(c.key);
      const next = pickDefaultModel(list.filter(m => m.id !== (c.model || DEFAULT_MODEL)), null);
      if(!list.length || !next) throw e;
      Object.assign(c, {model: next, models: list});
      try { localStorage.setItem(AIK, JSON.stringify(c)); } catch(_){}
      if(window.Sync && Sync.ready()) Sync.pushAIConfig({key: c.key, model: next}).catch(() => {});
      if(ED !== my) return;
      msg.textContent = `${next} 모델로 영수증을 읽고 있습니다…`;
      r = await geminiRecognize(ED.img, c);
      toast(`AI 모델을 ${next}(으)로 바꿨습니다`);
    }
    if(ED !== my) return;
    applyAIResult(r);
  } catch(e){
    if(ED === my){ msg.className = 'sub warn'; msg.style.marginTop = 0; msg.textContent = e.message; }
  } finally { if(ED === my) updateAIBtn(false); }
}
function applyAIResult(o){
  const msg = $('#edAIMsg');
  const items = Array.isArray(o && o.items) ? o.items : [];
  const fresh = {}, hits = new Set();
  items.forEach(it => {
    let name = String(it.name || it.label || '').replace(/[<>]/g,'').trim().slice(0, 30);
    let amt = Math.round(Number(it.amount));
    if(!name || !isFinite(amt) || amt === 0) return;
    const canon = canonicalName(name) || (it.label ? canonicalName(it.label) : null);
    if(canon) name = canon;
    else if(!edItems().some(i => i.name === name)) ED.extra.push({name, group: GN[it.group] ? it.group : guessGroup(name)});
    if(/차감/.test(name) && amt > 0) amt = -amt;
    fresh[name] = (fresh[name] || 0) + amt; hits.add(name);
  });
  if(!hits.size){ msg.className = 'sub warn'; msg.textContent = '인식된 항목이 없습니다. 더 선명한 사진으로 다시 시도하세요.'; return; }
  const mm = o.month && String(o.month).match(/^(20\d{2})-(\d{1,2})$/);
  if(mm && +mm[2] >= 1 && +mm[2] <= 12){
    if(![...$('#edYear').options].some(op => +op.value === +mm[1])) $('#edYear').insertAdjacentHTML('beforeend', `<option>${+mm[1]}</option>`);
    $('#edYear').value = +mm[1]; $('#edMonth').value = +mm[2]; edMonthChanged();
  }
  if(o.total && isFinite(o.total)) $('#edReceipt').value = fmt(o.total);
  renderEdGroups(fresh, placeholdersFor(edKey()));
  $('#edGroups').querySelectorAll('input').forEach(inp => {
    if(hits.has(inp.dataset.n)){ const row = inp.closest('.erow'); row.classList.add('hit'); row.classList.remove('inactive'); }
  });
  recalc();
  const sum = Object.values(fresh).reduce((a,b) => a+b, 0), tot = parseNum($('#edReceipt').value);
  const check = tot ? (sum === tot ? ' · 총액 일치 ✓' : ` · 총액과 ${fmt(Math.abs(sum - tot))}원 차이, 확인 필요`) : '';
  msg.className = 'sub ' + (tot && sum !== tot ? 'warn' : 'ok'); msg.style.marginTop = 0;
  msg.textContent = `${hits.size}개 항목 인식${mm ? ` · ${+mm[1]}년 ${+mm[2]}월분` : ''}${check}`;
}

/* settings */
function fillModelSelect(list, selected){
  const sel = $('#aiModel');
  const opts = list && list.length ? list : [{id: selected || DEFAULT_MODEL, label: selected || DEFAULT_MODEL}];
  sel.innerHTML = opts.map(m => `<option value="${esc(m.id)}" ${m.id===selected?'selected':''}>${esc(m.label)}${m.label!==m.id?` (${esc(m.id)})`:''}</option>`).join('');
}
function openAISettings(){
  const c = aiCfg();
  $('#aiKey').value = c.key || ''; $('#aiKey').type = 'password'; $('#aiKeyShow').textContent = '보기';
  $('#aiAuto').checked = c.auto !== false;
  fillModelSelect(c.models, c.model || DEFAULT_MODEL);
  $('#aiMsg').textContent = c.key ? '' : '키를 입력하고 ‘목록 불러오기’를 누르면 사용할 수 있는 모델이 표시됩니다.';
  $('#aiMsg').className = 'hint';
  $('#aiSet').classList.add('open');
}
function closeAISettings(){ $('#aiSet').classList.remove('open'); }
$('#aiSet').addEventListener('click', e => { if(e.target.id === 'aiSet' || e.target.closest('[data-close-ai]')) closeAISettings(); });
$('#aiKeyShow').onclick = () => { const k = $('#aiKey'); k.type = k.type === 'password' ? 'text' : 'password'; $('#aiKeyShow').textContent = k.type === 'password' ? '보기' : '숨기기'; };
let aiModels = null;
$('#aiLoad').onclick = async () => {
  const key = $('#aiKey').value.trim(), m = $('#aiMsg');
  if(!key){ m.className = 'hint warn'; m.textContent = '먼저 API 키를 입력하세요.'; return; }
  m.className = 'hint'; m.textContent = '모델 목록을 불러오는 중…';
  try {
    aiModels = await listModels(key);
    if(!aiModels.length) throw new Error('사용 가능한 모델이 없습니다');
    fillModelSelect(aiModels, pickDefaultModel(aiModels, aiCfg().model));
    m.className = 'hint ok'; m.textContent = `키 확인 완료 · 모델 ${aiModels.length}개`;
  } catch(e){ m.className = 'hint warn'; m.textContent = e.message; }
};
$('#aiSave').onclick = async () => {
  const key = $('#aiKey').value.trim();
  let models = aiModels || aiCfg().models || null, model = $('#aiModel').value || DEFAULT_MODEL;
  if(key && !aiModels){
    // 목록을 불러오지 않고 저장한 경우: 키로 사용 가능한 모델을 확인해 자동 선택
    const m = $('#aiMsg'); m.className = 'hint'; m.textContent = '키와 모델을 확인하는 중…';
    try { models = await listModels(key); if(models.length) model = pickDefaultModel(models, model); }
    catch(e){ m.className = 'hint warn'; m.textContent = e.message; return; }
  }
  const c = {key, model, auto: $('#aiAuto').checked, models};
  try { localStorage.setItem(AIK, JSON.stringify(c)); } catch(e){ return toast('설정을 저장하지 못했습니다'); }
  closeAISettings(); updateAIBtn(false);
  if(key && window.Sync && Sync.ready()){
    Sync.pushAIConfig({key, model}).then(() => toast('AI 인식 설정을 저장했습니다 · 모든 편집자 기기에 적용됩니다'))
      .catch(e => toast('이 기기에는 저장했지만 다른 편집자에게 공유하지 못했습니다: ' + e.message));
  } else toast(key ? 'AI 인식 설정을 저장했습니다' : 'API 키가 비어 있습니다');
};
$('#aiClear').onclick = () => {
  const shared = window.Sync && Sync.ready();
  if(!confirm(shared ? 'Gemini API 키를 삭제할까요? 편집 권한이 있는 모든 기기에서 함께 삭제됩니다.' : '저장된 Gemini API 키를 이 브라우저에서 삭제할까요?')) return;
  localStorage.removeItem(AIK); aiModels = null; closeAISettings(); updateAIBtn(false);
  if(shared) Sync.pushAIConfig(null).then(() => toast('모든 편집자 기기에서 API 키를 삭제했습니다')).catch(e => toast('이 기기에서만 삭제했습니다: ' + e.message));
  else toast('API 키를 삭제했습니다');
};
$('#edAI').onclick = runAI;

/* ---------- viewer ---------- */
function openViewer(src){ const v = $('#viewer'); $('#viewerImg').src = src; v.classList.remove('zoom'); v.classList.add('open'); }
$('#viewer').addEventListener('click', e => {
  const v = $('#viewer');
  if(e.target.tagName === 'IMG') v.classList.toggle('zoom'); else v.classList.remove('open');
});

/* ---------- wiring ---------- */
$('#btnAdd').onclick = () => { if(!VIEW) openEditor(null); };
$('#editor').addEventListener('click', e => { if(e.target.id === 'editor' || e.target.closest('[data-close]')) closeEditor(); });
document.addEventListener('keydown', e => { if(e.key === 'Escape'){ if($('#aiSet').classList.contains('open')) closeAISettings(); else if($('#viewer').classList.contains('open')) $('#viewer').classList.remove('open'); else if(ED) closeEditor(); } });
$('#edYear').onchange = $('#edMonth').onchange = edMonthChanged;
$('#edFile').onchange = e => { handleFile(e.target.files[0]); e.target.value = ''; };
const drop = $('#drop');
['dragover','dragenter'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.style.borderColor = 'var(--accent)'; }));
['dragleave','drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.style.borderColor = ''; }));
drop.addEventListener('drop', e => handleFile(e.dataTransfer.files[0]));
document.addEventListener('paste', e => {
  if(!ED) return;
  const f = [...(e.clipboardData && e.clipboardData.files || [])].find(f => /^image\//.test(f.type));
  if(f){ e.preventDefault(); handleFile(f); }
});
$('#edImg').onclick = () => ED && ED.img && openViewer(ED.img);
$('#edImgDel').onclick = () => { setThumb(null); ED.imgChanged = true; };
$('#edShowAll').onchange = e => $('#edRight').classList.toggle('show-all', e.target.checked);
$('#edReceipt').addEventListener('input', recalc);
$('#edReceipt').addEventListener('blur', e => { const n = parseNum(e.target.value); e.target.value = n ? fmt(n) : ''; recalc(); });
$('#edPrev').onclick = () => {
  const keys = monthKeys(), k = edKey();
  const src = S.months[shift(k,-1)] ? shift(k,-1) : keys.filter(x => x < k).pop() || keys[keys.length-1];
  if(!src) return toast('불러올 데이터가 없습니다');
  const v = S.months[src].vals;
  $('#edGroups').querySelectorAll('input').forEach(inp => { const n = v[inp.dataset.n]; inp.value = n ? fmt(n) : ''; });
  recalc(); toast(`${label(src)}분 값을 채웠습니다. 바뀐 금액만 수정하세요.`);
};
$('#edClear').onclick = () => { $('#edGroups').querySelectorAll('input').forEach(i => { i.value=''; i.closest('.erow').classList.remove('hit'); }); recalc(); };
$('#edParse').onclick = () => {
  const txt = $('#edText').value.trim();
  if(!txt) return toast('먼저 영수증 텍스트를 붙여넣으세요');
  const {found, total, month} = parseReceiptText(txt);
  if(month){
    if(![...$('#edYear').options].some(o => +o.value === month.y)) $('#edYear').insertAdjacentHTML('beforeend', `<option>${month.y}</option>`);
    $('#edYear').value = month.y; $('#edMonth').value = month.m; edMonthChanged();
  }
  let c = 0;
  $('#edGroups').querySelectorAll('input').forEach(inp => {
    const n = inp.dataset.n;
    if(found[n] != null){ inp.value = found[n] ? fmt(found[n]) : ''; const row = inp.closest('.erow'); row.classList.add('hit'); row.classList.remove('inactive'); c++; }
  });
  if(total) $('#edReceipt').value = fmt(total);
  recalc();
  $('#edParseMsg').textContent = c ? `${c}개 항목 인식${total?' · 총액':''}${month?` · ${month.y}년 ${month.m}월분`:''} (파란 테두리 확인)` : '인식된 항목이 없습니다';
};
$('#newAdd').onclick = () => {
  const name = $('#newName').value.trim(), group = $('#newGroup').value;
  if(!name) return;
  if(edItems().some(i => i.name === name)) return toast('이미 있는 항목입니다');
  const cur = edValues(); ED.extra.push({name, group});
  const ph = {}; $('#edGroups').querySelectorAll('input').forEach(i => { if(i.placeholder!=='0') ph[i.dataset.n] = parseNum(i.placeholder); });
  renderEdGroups(cur, ph); $('#newName').value = '';
  const inp = [...$('#edGroups').querySelectorAll('input')].find(i => i.dataset.n === name); if(inp) inp.focus();
};
$('#newName').addEventListener('input', e => { $('#newGroup').value = guessGroup(e.target.value); });
$('#edSave').onclick = saveEditor;
$('#edDelete').onclick = async () => {
  const k = ED.orig; if(!k || !confirm(`${label(k)}분 관리비를 삭제할까요?`)) return;
  delete S.months[k]; tombstone(k); await IDB.del(k);
  if(save()){ closeEditor(); cur = null; renderAll(); toast('삭제했습니다'); }
};
$('#appTitle').onclick = () => { if(VIEW) return; const t = prompt('앱 이름', S.title || ''); if(t && t.trim()){ S.title = t.trim(); S.titleUpdated = stamp(); save(); renderAll(); } };

/* menu */
$('#btnMenu').onclick = e => { e.stopPropagation(); $('#menu').classList.toggle('open'); };
document.addEventListener('click', e => { if(!e.target.closest('.menu-wrap')) $('#menu').classList.remove('open'); });
$('#menu').addEventListener('click', async e => {
  const act = e.target.dataset.act; if(!act) return;
  $('#menu').classList.remove('open');
  if(act === 'ai'){ openAISettings(); return; }
  if(act === 'sync' || act === 'connect'){ if(window.Sync) Sync.open(); return; }
  if(act === 'logout'){ if(window.Sync) Sync.logout(); return; }
  if(act === 'syncnow'){ if(window.Sync && Sync.ready()) Sync.run(); else if(window.Sync) Sync.open(); return; }
  if(act === 'export'){
    const images = {};
    for(const k of monthKeys()) if(S.months[k].img){ const d = await IDB.get(k); if(d) images[k] = d; }
    const blob = new Blob([JSON.stringify({app:'aptfee', v:1, exported:new Date().toISOString(), state:S, images})], {type:'application/json'});
    const a = document.createElement('a'), d = new Date();
    a.href = URL.createObjectURL(blob); a.download = `관리비_백업_${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('백업 파일을 저장했습니다');
  } else if(act === 'import'){
    $('#importFile').click();
  } else if(act === 'reset'){
    if(!confirm('모든 등록 내역과 영수증 이미지를 지우고 초기 데이터로 되돌릴까요?')) return;
    S = replaceState(seedState()); await IDB.clear(); save(); cur = null; tab = null; renderAll(); toast('초기 데이터로 되돌렸습니다');
  }
});
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if(!f) return;
  try {
    const j = JSON.parse(await f.text());
    if(!j || j.app !== 'aptfee' || !j.state || !j.state.months) throw new Error('관리비 백업 파일이 아닙니다');
    if(!confirm('현재 데이터를 백업 파일 내용으로 바꿀까요?')) return;
    S = replaceState(j.state); await IDB.clear();
    for(const [k,d] of Object.entries(j.images || {})) await IDB.put(k, d);
    save(); cur = null; tab = null; renderAll(); toast('백업을 불러왔습니다');
  } catch(err){ toast('불러오기 실패: ' + err.message); }
};

// 화면 회전·창 크기 변경 시 차트를 새 폭에 맞춰 다시 그림 (차트가 폭을 붙잡지 않도록 SVG는 100% 폭)
let rT, lastW = 0;
const chartWidths = () => $('#chart').clientWidth + 'x' + $('#cmpChart').clientWidth;
function onResize(){ clearTimeout(rT); rT = setTimeout(() => { const w = chartWidths(); if(w !== lastW){ lastW = w; renderChart(); renderCompare(); } }, 120); }
if(window.ResizeObserver){ const ro = new ResizeObserver(onResize); ro.observe($('#chart')); ro.observe($('#cmpChart')); }
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 250));

/* ---------- 역할: 편집자 / 보기 전용 ----------
 * 편집자: 이 브라우저에 편집 키(GitHub 토큰)가 연결된 경우. 실제 권한은 sync.js가 GitHub에서 확인하고,
 *         키가 회수·만료되면 자동으로 보기 전용으로 바뀝니다.
 * 로컬 모드: PC에서 파일로 직접 열면(file://) 기존처럼 이 기기 안에서 등록·수정.
 * 보기 전용: 그 밖의 경우. 소유자가 공개한 최신 데이터(data/latest.json)를 보여줍니다. */
const LOCAL_FILE = location.protocol === 'file:';
function hasEditorKey(){
  try { const c = JSON.parse(localStorage.getItem('aptfee.sync')) || {}; return !!(c.token && c.repo); } catch(e){ return false; }
}
S = load();
VIEW = !LOCAL_FILE && !hasEditorKey();
document.body.classList.toggle('view-only', VIEW);
if(VIEW) S = seedState(); // 공개 데이터를 받기 전까지는 초기 데이터
renderAll();
async function loadPublic(){
  if(!VIEW) return;
  try {
    const r = await fetch('data/latest.json?t=' + Date.now(), {cache: 'no-store'});
    if(!r.ok) return;
    const j = await r.json();
    if(!j || j.app !== 'aptfee' || !j.state || !j.state.months || !Array.isArray(j.state.items) || !VIEW) return;
    S = {v: 1, ...j.state}; MAP = null; cur = null; tab = null;
    renderAll();
  } catch(e){}
}
loadPublic();
lastW = chartWidths();
