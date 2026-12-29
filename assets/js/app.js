
'use strict';
const SEED = window.APT_SEED || {months:[], items:[]};
const GROUPS = [
  {k:'gen',  n:'일반관리비', icon:'🏢'},
  {k:'heat', n:'난방비',     icon:'🔥'},
  {k:'elec', n:'전기료',     icon:'⚡'},
  {k:'water',n:'수도료',     icon:'💧'},
];
const GN = Object.fromEntries(GROUPS.map(g=>[g.k,g]));
const STACK = ['water','gen','elec','heat']; // 막대 아래 → 위 (이웃 색끼리 구분이 잘 되는 순서)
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
  if(!keys.length){ $('#btnEdit').hidden = true; el.innerHTML = HERO_BG + `<div class="hero-label">관리비 합계</div><div class="hero-total"><span class="num">0</span><span class="won">원</span></div><div class="hero-meta">아래 ‘등록’ 버튼으로 시작하세요.</div>`; return; }
  const idx = keys.indexOf(cur), latest = keys[keys.length-1];
  const sm = summary(cur), pm = summary(shift(cur,-1)), ym = summary(shift(cur,-12));
  const {y,m} = pk(cur);
  const tiles = GROUPS.map(G => `<div class="htile"><div class="k"><i style="background:var(--${G.k})"></i>${G.n}</div><div class="v">${fmt(sm.g[G.k])}<small>원</small></div></div>`).join('');
  el.innerHTML = HERO_BG + `
    <div class="hero-top">
      <span class="hero-label">관리비 합계</span>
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
    <div class="htiles">${tiles}</div>`;
  el.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { const k = keys[idx + Number(b.dataset.nav)]; if(k) setCur(k); });
  $('#btnEdit').hidden = false;
  $('#btnEdit').title = `${label(cur)}분 수정`;
}

/* ---------- status table ---------- */
function renderStatus(){
  const el = $('#statusCard');
  if(!cur){ el.innerHTML = '<h3>항목별 관리비 현황</h3><p class="sub">데이터 없음</p>'; return; }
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
  el.innerHTML = `<div class="card-head"><h3>${label(cur)} 항목별 관리비 현황</h3><span class="sub">단위: 원 · 증가 <span style="color:var(--up)">+</span> / 감소 <span style="color:var(--down)">−</span></span></div>
    <table class="tbl"><thead><tr><th>항목</th><th>당월</th><th title="${label(p)}분 대비">전월대비</th><th title="${label(y)}분 대비">전년대비</th></tr></thead><tbody>${rows}</tbody></table>`;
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
// anchor(i): 해당 월 툴팁을 띄울 기준점(viewBox 좌표). select(i)로 선택 월을 미리 표시하고,
// 마우스가 차트를 벗어나면 다시 선택 월로 돌아갑니다.
function bindHover(svg, wrap, tip, pick, show, clear, anchor){
  let lastI = -1, defI = null;
  const place = i => {
    const a = anchor && anchor(i); if(!a) return;
    const r = svg.getBoundingClientRect(), k = r.width ? r.width / svg.viewBox.baseVal.width : 1;
    tipPos(tip, wrap, a.x * k, a.y * k);
  };
  const select = i => {
    defI = i; if(i == null) return;
    lastI = i;
    if(show(i)) place(i); else { tip.style.display = 'none'; lastI = -1; }
  };
  const reset = () => { tip.style.display = 'none'; clear(); lastI = -1; if(defI != null) select(defI); };
  const move = e => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const sx = r.width ? svg.viewBox.baseVal.width / r.width : 1; // 화면 크기가 바뀌는 중에도 정확히 고르도록
    const i = pick(x * sx);
    if(i == null){ if(e.pointerType==='mouse') reset(); return; }
    if(i !== lastI){ lastI = i; if(!show(i)){ tip.style.display='none'; return; } }
    if(tip.style.display !== 'none' || i===lastI) tipPos(tip, wrap, x, y);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', e => { if(e.pointerType==='mouse') reset(); });
  return {select};
}
function drawBars(year){
  // 넓은 막대 + 항목마다 둥근 블록 + 블록 사이 간격, 축·격자 없이 깔끔하게 (값은 터치/마우스로 확인)
  const wrap = $('#chart'), W = Math.max(280, wrap.clientWidth), small = W < 520, H = small ? 240 : 300;
  const M = {l:4, r:4, t:10, b:28}, pw = W-M.l-M.r, ph = H-M.t-M.b;
  const totals = monthKeys().map(k => summary(k).total);
  const top = Math.max(...totals, 1) * 1.03;
  const Y = v => M.t + ph - v/top*ph, slot = pw/12;
  const bw = Math.max(12, Math.min(72, slot * .8)), gap = small ? 2 : 2.5, rad = small ? 5 : 8;
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="${year}년 월별 관리비 누적 막대 차트">`;
  for(let i=0;i<12;i++){
    const k = mk(year, i+1), cx = M.l + slot*i + slot/2, isCur = k===cur;
    s += `<text class="ax ${isCur?'cur':''}" x="${cx}" y="${H-10}" text-anchor="middle">${i+1}${W<420?'':'월'}</text>`;
    if(isCur) s += `<circle cx="${cx}" cy="${H-2}" r="2.5" fill="var(--accent)"/>`;
    const sm = summary(k); if(!sm) continue;
    const segs = STACK.map(g => [g, sm.g[g]]).filter(([,v]) => v > 0);
    let acc = 0; s += `<g class="bar" data-i="${i}">`;
    segs.forEach(([g,v], j) => {
      const yb = Y(acc), yt = Y(acc+v); acc += v;
      const first = j === 0, last = j === segs.length-1;
      const y = yt + (last ? 0 : gap/2), h = (yb - yt) - (last ? 0 : gap/2) - (first ? 0 : gap/2);
      if(h < 1) return;
      s += `<rect class="seg" x="${(cx - bw/2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(rad, h/2, bw/2).toFixed(1)}" fill="var(--${g})"/>`;
    });
    s += `</g>`;
  }
  s += `</svg><div class="tip"></div>`;
  wrap.innerHTML = s;
  const svg = wrap.querySelector('svg'), tip = wrap.querySelector('.tip');
  const hv = bindHover(svg, wrap, tip,
    x => { const i = Math.floor((x - M.l)/slot); return i>=0 && i<12 ? i : null; },
    i => {
      const k = mk(year, i+1), sm = summary(k);
      svg.querySelectorAll('.bar').forEach(b => b.classList.toggle('dim', Number(b.dataset.i)!==i));
      if(!sm) return false;
      const pm = summary(shift(k,-1)), ym = summary(shift(k,-12));
      tip.innerHTML = `<b>${label(k)}분</b>` + GROUPS.map(G => `<div class="r"><span><i style="background:var(--${G.k})"></i>${G.n}</span><em>${fmt(sm.g[G.k])}</em></div>`).join('');
      return true;
    },
    () => svg.querySelectorAll('.bar').forEach(b => b.classList.remove('dim')),
    i => { const sm = summary(mk(year, i+1)); return sm ? {x: M.l + slot*i + slot/2, y: Y(sm.total)} : null; }
  );
  // 히어로에서 선택한 달이 이 연도면 미리 선택해 툴팁 표시
  if(cur && pk(cur).y === year) hv.select(pk(cur).m - 1);
  $('#legend').innerHTML = GROUPS.map(G => `<span><i style="background:var(--${G.k})"></i>${G.n}</span>`).join('');
  const ks = monthKeys().filter(k => pk(k).y===year), sum = ks.reduce((a,k)=>a+summary(k).total,0);
  const hy = ks.length ? ks.reduce((a,k)=>{ const t=summary(k).total; return t>a.t?{k,t}:a; },{t:-1}) : null;
  $('#stats').innerHTML = ks.length ? `<span>${year}년 누계 <b>${fmt(sum)}원</b></span><span>월평균 <b>${fmt(sum/ks.length)}원</b> (${ks.length}개월)</span><span>최고 <b>${pk(hy.k).m}월 ${fmt(hy.t)}원</b></span>` : '';
}
function drawLines(o){
  // 월별 관리비 현황(연도별 비교): 직선 꺾은선 + 최신 연도 그라데이션 영역, 월마다 세로 점선,
  // 마우스/터치 시 세로 기준선과 속이 빈 원 표시. 세로축 숫자 없이, 값이 없는 0~15만 구간은 잘라서 그림.
  const wrap = o.wrap, W = Math.max(280, wrap.clientWidth), small = W < 520, H = small ? 270 : 330;
  const ys = years(), latestY = ys[ys.length-1];
  const G = o.group || 'all';
  const data = ys.map(y => ({y, v: Array.from({length:12}, (_,i) => { const s = summary(mk(y,i+1)); return s ? (G==='all' ? s.total : s.g[G]) : null; })}));
  const flat = data.flatMap(d => d.v).filter(v => v != null);
  const mx = Math.max(...flat, 1), mn = Math.min(...flat, mx);
  let step, lo;
  if(G === 'all'){
    step = 50000;
    const CUT = 150000;                                // 이 아래는 잘라서 표시
    lo = mn >= CUT + step*0.2 ? CUT : Math.max(0, Math.floor(mn*0.9/step)*step);
  } else {                                             // 영역별: 값 범위에 맞춰 아래쪽을 잘라 변화가 잘 보이도록
    step = niceStep(Math.max(mx - mn, mx*0.2), 4);
    lo = Math.max(0, Math.floor(mn*0.85/step)*step);
  }
  const hi = Math.max(lo + step, Math.ceil(mx*1.04/step)*step);
  const BREAK = 0;
  const M = {l: small ? 8 : 12, r: small ? 8 : 12, t: 12, b: 28}, pw = W-M.l-M.r, ph = H-M.t-M.b-BREAK;
  const X = i => M.l + 6 + (pw-12)*i/11, Y = v => M.t + ph - (Math.max(v, lo)-lo)/(hi-lo)*ph;
  const baseY = M.t + ph + BREAK;                     // 0 기준선 위치
  const segs = d => { const out = []; let c = null; d.v.forEach((v,i) => { if(v==null){ c = null; return; } if(!c){ c = []; out.push(c); } c.push(i); }); return out; };
  const pathOf = (d, idx) => idx.map((i,j) => `${j?'L':'M'}${X(i).toFixed(1)},${Y(d.v[i]).toFixed(1)}`).join('');
  const gid = 'cmpFill' + Math.random().toString(36).slice(2,7);
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="연도별 월 관리비 비교 차트">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${yearColor(latestY)}" stop-opacity=".32"/><stop offset="1" stop-color="${yearColor(latestY)}" stop-opacity="0"/></linearGradient></defs>`;
  // 월별 세로 점선 + 월 이름
  for(let i=0;i<12;i++) s += `<line class="vgrid" x1="${X(i)}" x2="${X(i)}" y1="${M.t}" y2="${baseY}"/><text class="ax" x="${X(i)}" y="${H-8}" text-anchor="middle">${i+1}${W<420?'':'월'}</text>`;
  // 최신 연도 영역 (아래로 갈수록 투명)
  const last = data[data.length-1];
  segs(last).forEach(idx => { s += `<path d="${pathOf(last, idx)}L${X(idx[idx.length-1]).toFixed(1)},${baseY}L${X(idx[0]).toFixed(1)},${baseY}Z" fill="url(#${gid})"/>`; });
  s += `<line class="xh2" data-xh x1="${X(0)}" x2="${X(0)}" y1="${M.t}" y2="${baseY}" stroke="${yearColor(latestY)}" visibility="hidden"/>`;
  // 선: 오래된 연도부터 그려 최신이 위에 오도록
  data.forEach(d => segs(d).forEach(idx => { s += `<path d="${pathOf(d, idx)}" fill="none" stroke="${yearColor(d.y)}" stroke-width="${d.y===latestY ? 2.6 : 2.2}" stroke-linejoin="round" stroke-linecap="round"/>`; }));
  // 마우스/터치 때만 보이는 속이 빈 원
  data.forEach(d => d.v.forEach((v,i) => { if(v!=null) s += `<circle class="ring" data-i="${i}" cx="${X(i)}" cy="${Y(v)}" r="6" fill="var(--surface)" stroke="${yearColor(d.y)}" stroke-width="2.5"/>`; }));
  s += `</svg><div class="tip"></div>`;
  wrap.innerHTML = s;
  const svg = wrap.querySelector('svg'), tip = wrap.querySelector('.tip'), xh = svg.querySelector('[data-xh]');
  const pickI = x => { const i = Math.round((x - M.l - 6)/((pw-12)/11)); return i>=0 && i<12 ? i : null; };
  const hv = bindHover(svg, wrap, tip, pickI,
    i => {
      const rows = data.slice().reverse().filter(d => d.v[i]!=null);
      svg.querySelectorAll('.ring').forEach(p => p.classList.toggle('on', Number(p.dataset.i)===i));
      if(!rows.length){ xh.setAttribute('visibility', 'hidden'); return false; }
      xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.setAttribute('visibility', 'visible');
      // 배지: 가장 최근 연도의 전년 동월 대비 증감률
      const nw = rows[0], pv = data.find(e => e.y === nw.y-1);
      let badge = '';
      if(pv && pv.v[i]){ const p = (nw.v[i]-pv.v[i])/pv.v[i]*100, up = p > 0; badge = `<span class="tbadge ${up?'up':p<0?'down':''}" title="${nw.y}년 전년 동월 대비">${up?'↗':p<0?'↘':'→'} ${Math.abs(p).toFixed(1)}%</span>`; }
      tip.innerHTML = `<div class="thead"><b>${i+1}월분${G==='all' ? '' : ' ' + GN[G].n}</b>${badge}</div>` + rows.map(d => `<div class="r"><span><i style="background:${yearColor(d.y)}"></i>${d.y}년</span><em>${fmt(d.v[i])}원</em></div>`).join('');
      return true;
    },
    () => { xh.setAttribute('visibility', 'hidden'); svg.querySelectorAll('.ring.on').forEach(p => p.classList.remove('on')); },
    i => { const vs = data.map(d => d.v[i]).filter(v => v != null); return vs.length ? {x: X(i), y: Math.min(...vs.map(Y))} : null; }
  );
  if(cur) hv.select(pk(cur).m - 1);   // 히어로에서 선택한 달 미리 표시
  if(o.legend) o.legend.innerHTML = ys.slice().reverse().map(y => `<span><i style="background:${yearColor(y)}"></i>${y}년</span>`).join('');
}

/* ---------- year compare (area) ---------- */
let cmpG = 'all';   // 월별 비교 차트 탭: all | gen | heat | elec | water
function renderCmpTabs(){
  const tabs = [{k:'all', n:'전체'}, ...GROUPS];
  $('#cmpTabs').innerHTML = tabs.map(t => `<button role="tab" data-g="${t.k}" aria-selected="${cmpG===t.k}" class="${cmpG===t.k?'on':''}">${t.n}</button>`).join('');
  $('#cmpTabs').querySelectorAll('button').forEach(b => b.onclick = () => { cmpG = b.dataset.g; renderCmpTabs(); renderCompare(); });
}
function renderCompare(){
  if(!$('#cmpTabs').children.length) renderCmpTabs();
  if(!monthKeys().length){ $('#cmpChart').innerHTML = '<p class="sub">등록된 내역이 없습니다.</p>'; $('#cmpLegend').innerHTML = ''; return; }
  drawLines({wrap: $('#cmpChart'), legend: $('#cmpLegend'), group: cmpG});
}

/* ---------- 종합 분석 ----------
 * computeAnalysis(기준월): 그 달까지의 데이터로 분석 수치를 계산 (저장용 구조화 데이터)
 * 영수증을 저장할 때마다 그 달의 분석을 S.analyses[월]에 함께 저장하고(동기화·공개 보기에도 포함),
 * 화면에서는 선택한 달의 저장된 분석을 보여줍니다. 저장된 분석이 없으면 즉석 계산해 보여줍니다. */
const ANALYSIS_V = 1;
function computeAnalysis(L){
  const {y, m} = pk(L);
  if(!S.months[L] || !S.months[shift(L, -12)]) return null;          // 전년 같은 달이 있어야 비교 가능
  const isAdj = n => /^기타조정/.test(n);
  const period = (yy, from, to) => {
    const o = {gen:0, heat:0, elec:0, water:0, total:0, n:0, items:{}};
    for(let i = from; i <= to; i++){
      const k = mk(yy, i), s = summary(k); if(!s) continue;
      for(const g in s.g) o[g] += s.g[g];
      o.total += s.total; o.n++;
      for(const [n, v] of Object.entries(S.months[k].vals)) if(!isAdj(n)) o.items[n] = (o.items[n] || 0) + v;
    }
    return o;
  };
  const pick = o => ({gen: o.gen, heat: o.heat, elec: o.elec, water: o.water, total: o.total, n: o.n});
  const A = period(y, 1, m), B = period(y-1, 1, m), C = period(y-2, 1, m), F = period(y-1, 1, 12);
  const restPrev = m < 12 ? period(y-1, m+1, 12) : null;
  const est = restPrev && restPrev.n === 12 - m && B.total ? Math.round((A.total + restPrev.total * (A.total / B.total)) / 1000) * 1000 : null;
  const monthsY = Array.from({length: m}, (_, i) => mk(y, i+1)).filter(k => S.months[k]);
  const tot = k => summary(k).total;
  const hiK = monthsY.reduce((a, k) => tot(k) > tot(a) ? k : a, monthsY[0]);
  const loK = monthsY.reduce((a, k) => tot(k) < tot(a) ? k : a, monthsY[0]);
  const names = new Set([...Object.keys(A.items), ...Object.keys(B.items)]);
  const items = [...names].map(n => ({n, g: groupOf(n), a: A.items[n] || 0, b: B.items[n] || 0})).map(x => ({...x, d: x.a - x.b}));
  const dT = A.total - B.total;
  const gd = GROUPS.map(G => ({k: G.k, d: A[G.k] - B[G.k]}));
  const driver = dT >= 0 ? gd.filter(g => g.d > 0).sort((p, q) => q.d - p.d)[0] : gd.filter(g => g.d < 0).sort((p, q) => p.d - q.d)[0];
  const drvItems = driver ? items.filter(x => x.g === driver.k && Math.sign(x.d) === Math.sign(driver.d) && Math.abs(x.d) >= Math.abs(driver.d) * 0.15).sort((p, q) => Math.abs(q.d) - Math.abs(p.d)).slice(0, 2) : [];
  const sL = summary(L), sP = summary(shift(L, -1)), sY = summary(shift(L, -12));
  const recentDrv = sY ? GROUPS.map(G => ({k: G.k, d: sL.g[G.k] - sY.g[G.k]})).sort((p, q) => Math.abs(q.d) - Math.abs(p.d))[0] : null;
  const wk = [mk(y-1,1), mk(y-1,2), mk(y-1,3), mk(y-1,12)], sk = [6,7,8,9].map(i => mk(y-1, i));
  const avgOf = ks => { const v = ks.map(summary).filter(Boolean); return v.length ? Math.round(v.reduce((a, s) => a + s.total, 0) / v.length) : null; };
  const heatShare = F.heat ? Math.round(wk.map(summary).filter(Boolean).reduce((a, s) => a + s.g.heat, 0) / F.heat * 100) : null;
  const elecPeak = (yy, upto) => { let best = null; for(let i = 1; i <= upto; i++){ const s = summary(mk(yy, i)); if(s && (!best || s.g.elec > best.v)) best = {i, v: s.g.elec}; } return best; };
  const slim = x => ({n: x.n, a: x.a, b: x.b});
  return {
    v: ANALYSIS_V, basis: L, y, m,
    A: pick(A), B: pick(B), C: pick(C), F: {total: F.total, n: F.n}, est,
    hi: {k: hiK, t: tot(hiK)}, lo: {k: loK, t: tot(loK)},
    driver: driver || null, drvItems: drvItems.map(slim),
    incr: items.filter(x => x.d > 0).sort((p, q) => q.d - p.d).slice(0, 4).map(slim),
    decr: items.filter(x => x.d < 0).sort((p, q) => p.d - q.d).slice(0, 3).map(slim),
    recent: {t: sL.total, p: sP ? sP.total : null, yoy: sY ? sY.total : null, drv: recentDrv},
    season: {heatShare, winter: avgOf(wk), summer: avgOf(sk), peakP: elecPeak(y-1, 12), peakY: elecPeak(y, m)},
  };
}
function analysisHTML(a, ai){
  const won = v => fmt(v) + '원';
  const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v)) + '원';
  const pct = (x, b) => b ? (x - b) / Math.abs(b) * 100 : null;
  const pctTxt = p => p == null ? '' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}%`;
  const cls = v => v > 0 ? 'up' : v < 0 ? 'down' : 'eq';
  const verb = v => v > 0 ? '늘었습니다' : v < 0 ? '줄었습니다' : '같습니다';
  const gname = k => (GN[k] || {}).n || k;
  const {y, m, A, B, C, F, est} = a;
  const dT = A.total - B.total, pT = pct(A.total, B.total);
  const tag = x => x.b === 0 && x.a > 0 ? '신규' : x.b < 0 && x.a === 0 ? '작년 차감 없음' : x.a < 0 && x.b === 0 ? '올해 차감' : '';
  const itemLine = x => { const d = x.a - x.b, t = tag(x); return `<li><span>${esc(x.n)}${t ? ` <em class="tag">${t}</em>` : ''}</span><b class="${cls(d)}">${signed(d)}${x.b > 0 && x.a > 0 ? ` <small>(${pctTxt(pct(x.a, x.b))})</small>` : ''}</b></li>`; };
  const groups = GROUPS.map(G => ({k: G.k, n: G.n, a: A[G.k], b: B[G.k], d: A[G.k] - B[G.k]}));
  const maxAbs = Math.max(...groups.map(g => Math.abs(g.d)), 1);
  const kpi = (label, value, sub) => `<div class="akpi"><span class="k">${label}</span><b>${value}</b>${sub ? `<span class="s">${sub}</span>` : ''}</div>`;
  const r = a.recent, se = a.season, dv = a.driver;
  return `
    <div class="akpis">
      ${kpi(`누계 (1~${m}월)`, won(A.total), `<span class="${cls(dT)}">전년 대비 ${signed(dT)} (${pctTxt(pT)})</span>`)}
      ${kpi('월평균', won(Math.round(A.total / A.n)), `전년 ${won(Math.round(B.n ? B.total / B.n : 0))}`)}
      ${kpi('가장 많이 낸 달', `${pk(a.hi.k).m}월 ${won(a.hi.t)}`, `가장 적은 달 ${pk(a.lo.k).m}월 ${won(a.lo.t)}`)}
      ${est ? kpi(`${y}년 연간 예상`, `약 ${won(est)}`, `${y-1}년 ${won(F.total)}`) : kpi(`${y}년 연간`, won(A.total), `${y-1}년 ${won(F.total)}`)}
    </div>
${ai ? aiHTML(ai) : `
    <div class="asec">
      <h4>한눈에 보기</h4>
      <ul class="anote">
        <li>${y}년 1~${m}월 관리비는 <b>${won(A.total)}</b>으로 전년 같은 기간보다 <b class="${cls(dT)}">${fmt(Math.abs(dT))}원(${pctTxt(pT)})</b> ${verb(dT)}.${C.n === m ? ` 같은 기간 기준 ${y-2}년 ${won(C.total)} → ${y-1}년 ${won(B.total)} → ${y}년 ${won(A.total)}으로 ${A.total > B.total && B.total > C.total ? '2년 연속 늘고 있습니다' : A.total < B.total && B.total < C.total ? '2년 연속 줄고 있습니다' : '증감이 엇갈립니다'}.` : ''}</li>
        ${dv && dT ? `<li>${dT > 0 ? '증가' : '감소'}분의 ${Math.round(Math.abs(dv.d) / Math.abs(dT) * 100)}%가 <b>${gname(dv.k)}</b>에서 나왔습니다 (${signed(dv.d)}, ${pctTxt(pct(A[dv.k], B[dv.k]))}).${a.drvItems.length ? ` 그중 ${a.drvItems.map(x => `${esc(x.n)}${tag(x) ? `(${tag(x)})` : ''} ${signed(x.a - x.b)}`).join(', ')}의 영향이 컸습니다.` : ''}</li>` : ''}
        ${est ? `<li>남은 ${12 - m}개월이 올해 증감률(${pctTxt(pT)})대로 움직이면 ${y}년 연간 관리비는 <b>약 ${won(est)}</b>으로, ${y-1}년(${won(F.total)})보다 약 ${won(Math.abs(Math.round((est - F.total) / 1000) * 1000))} ${est >= F.total ? '많을' : '적을'} 것으로 예상됩니다.</li>` : ''}
      </ul>
    </div>
`}
    <div class="asec">
      <h4>영역별 변화 <span class="sub">(1~${m}월 누계, 전년 대비)</span></h4>
      <div class="agroups">${groups.map(g => `
        <div class="agrow">
          <span class="an"><i style="background:var(--${g.k})"></i>${g.n}</span>
          <span class="av">${won(g.a)}</span>
          <span class="abar"><i class="${cls(g.d)}" style="width:${(Math.abs(g.d) / maxAbs * 100).toFixed(1)}%"></i></span>
          <span class="ad ${cls(g.d)}">${signed(g.d)}<small>${pctTxt(pct(g.a, g.b))}</small></span>
        </div>`).join('')}
      </div>
    </div>
    <div class="asec two">
      <div><h4>많이 늘어난 항목</h4><ul class="alist">${a.incr.map(itemLine).join('') || '<li><span>없음</span></li>'}</ul></div>
      <div><h4>줄어든 항목</h4><ul class="alist">${a.decr.map(itemLine).join('') || '<li><span>없음</span></li>'}</ul></div>
    </div>
${ai ? '' : `
    <div class="asec">
      <h4>${m}월분 살펴보기</h4>
      <ul class="anote">
        <li>${m}월분은 <b>${won(r.t)}</b>으로 ${r.p != null ? `전월보다 <b class="${cls(r.t - r.p)}">${signed(r.t - r.p)}</b>` : ''}${r.yoy != null ? `, 전년 ${m}월보다 <b class="${cls(r.t - r.yoy)}">${signed(r.t - r.yoy)} (${pctTxt(pct(r.t, r.yoy))})</b>` : ''}입니다.${r.drv ? ` 전년 같은 달과 비교해 가장 크게 달라진 영역은 <b>${gname(r.drv.k)}</b>(${signed(r.drv.d)})입니다.` : ''}</li>
        ${se.heatShare != null && se.winter != null && se.summer != null ? `<li>난방비는 계절 영향이 큽니다. ${y-1}년 난방비의 <b>${se.heatShare}%</b>가 겨울철(12~3월)에 몰렸고, 겨울철 월평균 관리비는 ${won(se.winter)}으로 여름철(6~9월) ${won(se.summer)}보다 약 ${won(Math.round((se.winter - se.summer) / 1000) * 1000)} 많았습니다.${m >= 11 || m <= 2 ? ' 12~3월분은 관리비가 크게 오를 수 있습니다.' : ''}</li>` : ''}
        ${se.peakP && se.peakY ? `<li>전기료는 여름철 냉방으로 ${y-1}년 ${se.peakP.i}월분(${won(se.peakP.v)})에 가장 높았고, ${y}년은 ${se.peakY.i}월분(${won(se.peakY.v)})이 가장 높았습니다.</li>` : ''}
      </ul>
    </div>
    `}`;
}
function aiHTML(ai){
  const sec = (title, cls, arr) => arr && arr.length ? `<div class="aisec ${cls}"><h4>${title}</h4><ul>${arr.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '';
  return `<div class="asec aibox">
      <div class="aisum"><span class="aibadge">✨ Gemini 분석</span><p>${esc(ai.summary)}</p></div>
      ${sec('주요 변화와 원인', 'c1', ai.causes)}
      ${sec('전망', 'c2', ai.outlook)}
      ${sec('절약 제안', 'c3', ai.tips)}
      ${sec('관리사무소 확인 사항', 'c4', ai.checks)}
    </div>`;
}
function renderAnalysis(){
  const el = $('#analysis'); if(!el) return;
  const k = cur;
  if(!k){ el.innerHTML = '<div class="card-head"><h3>종합 분석</h3></div><p class="sub">등록된 내역이 없습니다.</p>'; return; }
  const saved = S.analyses && S.analyses[k] && S.analyses[k].d && S.analyses[k].d.v === ANALYSIS_V ? S.analyses[k] : null;
  const a = saved ? saved.d : computeAnalysis(k);
  const hist = Object.keys(S.analyses || {}).filter(x => S.months[x]).sort().reverse();
  const when = t => { const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`; };
  const {y, m} = pk(k);
  const ai = saved && saved.ai ? saved.ai : null, st = aiAnaState[k] || {};
  const sub = ai ? `${y}년 1~${m}월분 기준 · Gemini(${esc(ai.model || '')}) 작성 · ${when(ai.at)}` : saved ? `${y}년 1~${m}월분 기준 · ${when(saved.at)} 저장 · AI 분석 없음` : a ? `${y}년 1~${m}월분 기준 · 즉석 계산 (저장 안 됨)` : '';
  const aiNote = st.busy ? `<div class="ainote busy"><span class="spin"></span>${esc(st.msg || 'Gemini가 종합 분석을 작성하고 있습니다… (10초 내외)')}</div>`
    : st.error ? `<div class="ainote err">${esc(st.error)}</div>`
    : a && !ai && !VIEW ? '<div class="ainote">아직 Gemini 분석이 없습니다. 아래 수치는 앱이 계산한 내용입니다. ‘AI로 분석’을 누르면 요약·원인·전망·제안을 작성합니다.</div>' : '';
  const histHTML = hist.length ? `<div class="ahist"><span class="sub">저장된 분석</span>${hist.map(x => `<button class="achip ${x === k ? 'on' : ''}" data-ak="${x}">${String(pk(x).y).slice(2)}.${pk(x).m}월</button>`).join('')}</div>` : '';
  el.innerHTML = `
    <div class="card-head"><h3>종합 분석</h3>
      <div class="ahead"><span class="sub">${sub}</span>${a && !VIEW ? `<button class="btn sm primary" id="anaSave" ${st.busy ? 'disabled' : ''}>${st.busy ? '분석 중…' : ai ? '✨ AI로 다시 분석' : '✨ AI로 분석'}</button>` : ''}</div>
    </div>
    ${histHTML}
    ${aiNote}
    ${a ? analysisHTML(a, ai) : `<p class="sub">${label(k)}분은 전년 같은 달 자료가 없어 분석할 수 없습니다.</p>`}`;
  el.querySelectorAll('[data-ak]').forEach(b => b.onclick = () => setCur(b.dataset.ak));
  const sb = $('#anaSave');
  if(sb) sb.onclick = () => {
    if(ai && !confirm(`${label(k)}분 종합 분석을 현재 데이터로 다시 계산하고 Gemini로 새로 작성할까요? (기존 분석은 바뀝니다)`)) return;
    runAIAnalysis(k, {manual: true, recompute: true});
  };
}
function saveAnalysis(k){
  const d = computeAnalysis(k); if(!d) return false;
  S.analyses = S.analyses || {}; S.analyses[k] = {at: Date.now(), d};
  return true;
}
// 편집자 기기에서 최근 달의 분석이 아직 저장되지 않았으면 한 번 만들어 둠 (이전에 등록한 달 포함)
function ensureLatestAnalysis(){
  if(VIEW) return;
  const keys = monthKeys(), L = keys[keys.length-1];
  if(!L || (S.analyses && S.analyses[L])) return;
  if(saveAnalysis(L)){ save(); renderAnalysis(); }
}

function setCur(k){ cur = k; tab = pk(k).y; renderAll(); }
function renderAll(){
  const keys = monthKeys();
  if(!cur || !S.months[cur]) cur = keys[keys.length-1] || null;
  $('#appTitle').textContent = S.title || '우리집 아파트 관리비';
  const sub = document.querySelector('.brand small'); if(sub) sub.textContent = VIEW ? '보기 전용 · 최신 등록 자료' : '월별 관리비 기록 · 비교';
  document.title = S.title || '우리집 관리비';
  renderHero(); renderStatus(); renderTabs(); renderChart(); renderCompare(); renderAnalysis();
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
  if(orig && orig !== key){ delete S.months[orig]; tombstone(orig); if(S.analyses) delete S.analyses[orig]; }
  if(S.deleted) delete S.deleted[key];
  const receipt = parseNum($('#edReceipt').value);
  const imgv = img ? (ED.imgChanged ? stamp() : (prevImgv || stamp())) : undefined;
  S.months[key] = {vals, img: !!img, updated: stamp(), ...(imgv ? {imgv} : {}), ...(receipt ? {receipt} : {})};
  const analysed = saveAnalysis(key);   // 등록할 때마다 그 달 기준 수치 분석을 저장하고
  if(save()){
    closeEditor(); setCur(key);
    toast(`${label(key)}분 관리비를 저장했습니다${analysed ? ' · 종합 분석을 작성합니다' : ''}`);
    if(analysed) runAIAnalysis(key);    // 이어서 Gemini가 종합 분석을 작성
  }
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
    const err = new Error(e.name === 'AbortError' ? '응답 시간이 초과되었습니다. 다시 시도하세요.' : 'Gemini에 연결하지 못했습니다. 인터넷 연결을 확인하세요.');
    err.retry = e.name !== 'AbortError'; throw err;
  }
  const j = await res.json().catch(() => ({}));
  if(!res.ok){
    const m = (j.error && j.error.message) || res.statusText || String(res.status);
    if((res.status === 400 || res.status === 403) && /api key|API_KEY|permission/i.test(m)) throw new Error('API 키가 올바르지 않습니다. 설정을 확인하세요.');
    if(res.status === 429){ const e = new Error('Gemini 사용 한도를 넘었습니다. 잠시 후 다시 시도하세요.'); e.retry = true; e.status = 429; throw e; }
    if(res.status === 404 || (res.status === 400 && /model/i.test(m) && /not found|not supported|unsupported|deprecated|no longer/i.test(m))){ const e = new Error('선택한 모델을 사용할 수 없습니다. 설정에서 모델을 다시 선택하세요.'); e.code = 'model'; throw e; }
    if(res.status >= 500){ const e = new Error(`Gemini 서버가 혼잡합니다. 잠시 후 다시 시도하세요. (${res.status}${m ? ': ' + String(m).slice(0, 60) : ''})`); e.retry = true; e.status = res.status; throw e; }
    throw new Error('Gemini 오류: ' + m);
  }
  return j;
}
// 서버 혼잡(5xx)·일시적 한도(429)·연결 끊김은 잠시 기다렸다 다시 시도하고,
// 그래도 안 되면 다른 Flash 모델로 한 번 더 시도합니다.
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
async function geminiGenerate(c, body, onStatus){
  const primary = (c.model || DEFAULT_MODEL).replace(/^models\//, '');
  let lastErr = null;
  const tryModel = async (model, waits) => {
    for(let i = 0; i < waits.length; i++){
      if(waits[i]){ onStatus && onStatus(`Gemini 서버가 혼잡해 다시 시도하는 중… (${i + 1}/${waits.length})`); await sleepMs(waits[i]); }
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 120000);
      try { return await geminiFetch(`models/${encodeURIComponent(model)}:generateContent`, c.key, body, ctl.signal); }
      catch(e){ lastErr = e; if(!e.retry) throw e; }
      finally { clearTimeout(to); }
    }
    return null;
  };
  let j = await tryModel(primary, [0, 2500, 6000]);
  if(j) return {j, model: primary};
  let list = c.models;
  if(!list || !list.length){ try { list = await listModels(c.key); } catch(e){ list = []; } }
  const alts = list.filter(m => m.id !== primary && /flash/.test(m.id));
  const alt = alts.length ? pickDefaultModel(alts, null) : null;
  if(alt){
    onStatus && onStatus(`${primary} 모델이 혼잡해 ${alt} 모델로 시도하는 중…`);
    j = await tryModel(alt, [0, 3000]);
    if(j) return {j, model: alt};
  }
  throw lastErr || new Error('Gemini 서버가 혼잡합니다. 잠시 후 다시 시도하세요.');
}
async function geminiRecognize(dataUrl, c, onStatus){
  const comma = dataUrl.indexOf(',');
  const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/jpeg';
  const body = {
    contents: [{role:'user', parts:[{inline_data:{mime_type:mime, data:dataUrl.slice(comma+1)}}, {text: aiPrompt()}]}],
    generationConfig: {temperature:0, responseMimeType:'application/json', responseSchema: AI_SCHEMA}
  };
  const {j} = await geminiGenerate(c, body, onStatus);
  const cand = j.candidates && j.candidates[0];
  const text = cand && cand.content ? (cand.content.parts || []).map(p => p.text || '').join('') : '';
  if(!text) throw new Error('인식 결과가 비어 있습니다' + (j.promptFeedback && j.promptFeedback.blockReason ? ` (${j.promptFeedback.blockReason})` : ''));
  try { return JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); }
  catch(e){ throw new Error('인식 결과를 해석하지 못했습니다. 다시 시도하세요.'); }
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
    try { r = await geminiRecognize(ED.img, c, t => { if(ED === my){ msg.className = 'sub'; msg.textContent = t; } }); }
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
      r = await geminiRecognize(ED.img, c, t => { if(ED === my){ msg.className = 'sub'; msg.textContent = t; } });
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

/* ---------- Gemini 종합 분석 ----------
 * 숫자는 앱이 계산(computeAnalysis)하고, Gemini(Flash)는 그 수치를 근거로 요약·원인·전망·제안·확인사항을 작성합니다.
 * 결과는 S.analyses[월].ai 에 저장되어 동기화·공개 보기에도 함께 표시됩니다(보는 사람은 키가 필요 없음). */
const AI_ANALYSIS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: {type: 'STRING', description: '2~3문장 요약'},
    causes: {type: 'ARRAY', items: {type: 'STRING'}, description: '주요 변화와 원인 3~5개'},
    outlook: {type: 'ARRAY', items: {type: 'STRING'}, description: '다음 달·계절 전망 2~3개'},
    tips: {type: 'ARRAY', items: {type: 'STRING'}, description: '가정에서 실천할 절약 제안 2~4개'},
    checks: {type: 'ARRAY', items: {type: 'STRING'}, description: '관리사무소에 확인해 볼 항목 1~3개'},
  },
  required: ['summary', 'causes', 'outlook', 'tips', 'checks'],
};
const aiAnaState = {};   // 월 → {busy, error}
function analysisFacts(a){
  // Gemini에 보낼 근거 자료 (금액만, 영수증 이미지·주소 없음)
  const {y, m} = a, L = a.basis, gk = ['gen','heat','elec','water'];
  const gName = k => GN[k].n;
  const row = k => { const s = summary(k); return s ? {월: label(k), 합계: s.total, ...Object.fromEntries(gk.map(g => [gName(g), s.g[g]]))} : null; };
  const recent = []; for(let i = 23; i >= 0; i--){ const r = row(shift(L, -i)); if(r) recent.push(r); }
  const itemYTD = (yy) => { const o = {}; for(let i = 1; i <= m; i++){ const mo = S.months[mk(yy, i)]; if(mo) for(const [n, v] of Object.entries(mo.vals)) if(!/^기타조정/.test(n)) o[n] = (o[n] || 0) + v; } return o; };
  const ia = itemYTD(y), ib = itemYTD(y-1);
  const itemChanges = [...new Set([...Object.keys(ia), ...Object.keys(ib)])].map(n => ({항목: n, 영역: gName(groupOf(n)), 올해누계: ia[n] || 0, 전년누계: ib[n] || 0, 증감: (ia[n] || 0) - (ib[n] || 0)}))
    .filter(x => x.증감 !== 0).sort((p, q) => Math.abs(q.증감) - Math.abs(p.증감)).slice(0, 12);
  const cv = S.months[L].vals, pv = (S.months[shift(L, -12)] || {vals:{}}).vals;
  const monthChanges = [...new Set([...Object.keys(cv), ...Object.keys(pv)])].filter(n => !/^기타조정/.test(n)).map(n => ({항목: n, 이번달: cv[n] || 0, 전년같은달: pv[n] || 0, 증감: (cv[n] || 0) - (pv[n] || 0)}))
    .filter(x => x.증감 !== 0).sort((p, q) => Math.abs(q.증감) - Math.abs(p.증감)).slice(0, 8);
  const pct = (x, b) => b ? Math.round((x - b) / Math.abs(b) * 1000) / 10 : null;
  return {
    기준: `${y}년 ${m}월분까지`,
    누계: {기간: `1~${m}월`, 올해: a.A.total, 전년: a.B.total, 증감: a.A.total - a.B.total, 증감률퍼센트: pct(a.A.total, a.B.total), 재작년: a.C.n === m ? a.C.total : null},
    월평균: {올해: Math.round(a.A.total / a.A.n), 전년: a.B.n ? Math.round(a.B.total / a.B.n) : null},
    최고월: {월: label(a.hi.k), 금액: a.hi.t}, 최저월: {월: label(a.lo.k), 금액: a.lo.t},
    연간: a.est ? {올해예상: a.est, 전년실적: a.F.total, 예상방법: '남은 달에 올해 누계 증감률을 적용한 단순 추정'} : {올해실적: a.A.total, 전년실적: a.F.total},
    영역별누계: gk.map(g => ({영역: gName(g), 올해: a.A[g], 전년: a.B[g], 증감: a.A[g] - a.B[g], 증감률퍼센트: pct(a.A[g], a.B[g])})),
    항목별누계변화_큰순: itemChanges,
    이번달: {월: label(L), 합계: a.recent.t, 전월: a.recent.p, 전년같은달: a.recent.yoy, 항목변화_전년같은달대비: monthChanges},
    계절: {전년난방비중_12_3월_퍼센트: a.season.heatShare, 전년겨울월평균: a.season.winter, 전년여름월평균: a.season.summer,
           전기료최고월_전년: a.season.peakP ? {월: `${a.season.peakP.i}월`, 금액: a.season.peakP.v} : null,
           전기료최고월_올해: a.season.peakY ? {월: `${a.season.peakY.i}월`, 금액: a.season.peakY.v} : null},
    최근24개월_영역별: recent,
  };
}
async function geminiAnalyze(a, c, onStatus){
  const prompt = `당신은 아파트 관리비를 분석해 주는 가계 재무 도우미입니다. 아래 JSON은 앱이 정확히 계산한 우리 집 관리비 수치입니다(단위: 원).
작성 규칙:
- 숫자는 반드시 JSON에 있는 값만 그대로 인용하고, 새로 더하거나 비율을 계산하지 마세요. 금액은 "123,456원", 비율은 "+8.1%" 형식.
- 쉬운 한국어 존댓말, 문장은 짧게(한 항목 1~2문장).
- summary: ${a.y}년 ${a.m}월분까지의 핵심을 2~3문장으로.
- causes: 전년 대비 주요 변화와 원인 3~5개. 영역·항목과 금액 근거를 함께.
- outlook: 다음 달과 다가오는 계절의 전망 2~3개. 전년 패턴을 근거로 하고 단정하지 말 것("~할 수 있습니다").
- tips: 데이터와 연결된, 가정에서 실천할 수 있는 절약 제안 2~4개.
- checks: 급증·신규·이례적인 항목 중 관리사무소에 확인해 볼 만한 것 1~3개와 이유.
- 근거가 없는 내용은 쓰지 마세요.

데이터:
${JSON.stringify(analysisFacts(a))}`;
  const body = {contents: [{role: 'user', parts: [{text: prompt}]}],
    generationConfig: {temperature: 0.4, responseMimeType: 'application/json', responseSchema: AI_ANALYSIS_SCHEMA}};
  {
    const {j, model: used} = await geminiGenerate(c, body, onStatus);
    const cand = j.candidates && j.candidates[0];
    const text = cand && cand.content ? (cand.content.parts || []).map(p => p.text || '').join('') : '';
    if(!text) throw new Error('AI 분석 결과가 비어 있습니다');
    let o; try { o = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); } catch(e){ throw new Error('AI 분석 결과를 해석하지 못했습니다'); }
    const clean = v => (Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean).slice(0, 6);
    if(!o || !String(o.summary || '').trim()) throw new Error('AI 분석 결과가 비어 있습니다');
    return {summary: String(o.summary).trim(), causes: clean(o.causes), outlook: clean(o.outlook), tips: clean(o.tips), checks: clean(o.checks), model: used};
  }
}
// 기준 월의 AI 분석 실행 (저장 시 자동, 또는 편집자 버튼)
async function runAIAnalysis(k, opts = {}){
  if(VIEW) return;
  const c = aiCfg();
  if(!c.key){ if(opts.manual) openAISettings(); else { aiAnaState[k] = {error: 'Gemini 키가 없어 AI 분석을 하지 못했습니다. 메뉴 › AI 인식 설정에서 키를 넣고 ‘AI로 다시 분석’을 누르세요.'}; renderAnalysis(); } return; }
  if(aiAnaState[k] && aiAnaState[k].busy) return;
  // 수치는 새로 계산하되, 기존 분석은 Gemini가 성공한 뒤에만 교체 (실패해도 이전 분석 유지)
  const prev = S.analyses && S.analyses[k];
  const d = opts.recompute || !prev ? computeAnalysis(k) : prev.d;
  if(!d){ toast(`${label(k)}분은 전년 같은 달 자료가 없어 분석할 수 없습니다`); return; }
  if(!prev){ S.analyses = S.analyses || {}; S.analyses[k] = {at: Date.now(), d}; save(); }
  aiAnaState[k] = {busy: true}; renderAnalysis();
  try {
    const ai = await geminiAnalyze(d, c, t => { aiAnaState[k] = {busy: true, msg: t}; renderAnalysis(); });
    const now = Date.now();
    // at을 갱신해야 다른 기기의 이전 분석보다 우선함
    S.analyses = S.analyses || {};
    S.analyses[k] = {at: now, d, ai: {...ai, at: now}};
    aiAnaState[k] = {};
    save(); renderAnalysis();
    toast(`${label(k)}분 AI 종합 분석을 저장했습니다`);
  } catch(e){
    aiAnaState[k] = {error: 'AI 분석 실패: ' + e.message};
    renderAnalysis();
  }
}

/* ---------- viewer ---------- */
function openViewer(src){ const v = $('#viewer'); $('#viewerImg').src = src; v.classList.remove('zoom'); v.classList.add('open'); }
$('#viewer').addEventListener('click', e => {
  const v = $('#viewer');
  if(e.target.tagName === 'IMG') v.classList.toggle('zoom'); else v.classList.remove('open');
});

/* ---------- wiring ---------- */
$('#btnAdd').onclick = () => { if(!VIEW) openEditor(null); };
$('#btnEdit').onclick = () => { if(!VIEW && cur && S.months[cur]) openEditor(cur); };
$('#btnXlsx').onclick = async () => {
  if(!window.XlsxExport || !monthKeys().length) return toast('내보낼 데이터가 없습니다');
  try {
    const {blob, filename, months} = XlsxExport.build(S, groupOf);
    const file = new File([blob], filename, {type: blob.type});
    // 아이폰 홈 화면 앱은 일반 다운로드가 잘 안 되어 공유 시트(파일에 저장)로 전달
    if(isStandalone() && navigator.canShare && navigator.canShare({files: [file]})){
      try { await navigator.share({files: [file], title: filename}); return; } catch(e){ if(e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`엑셀 파일을 내려받았습니다 (${months}개월)`);
  } catch(e){ toast('엑셀 파일을 만들지 못했습니다: ' + e.message); }
};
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
  delete S.months[k]; tombstone(k); if(S.analyses) delete S.analyses[k]; await IDB.del(k);
  if(save()){ closeEditor(); cur = null; renderAll(); toast('삭제했습니다'); }
};
$('#appTitle').onclick = () => { if(VIEW) return; const t = prompt('앱 이름', S.title || ''); if(t && t.trim()){ S.title = t.trim(); S.titleUpdated = stamp(); save(); renderAll(); } };

/* menu */
$('#btnMenu').onclick = e => { e.stopPropagation(); $('#menu').classList.toggle('open'); };
document.addEventListener('click', e => { if(!e.target.closest('.menu-wrap')) $('#menu').classList.remove('open'); });
$('#menu').addEventListener('click', async e => {
  const act = e.target.dataset.act; if(!act) return;
  $('#menu').classList.remove('open');
  if(act === 'reload'){ hardReload(); return; }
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
/* ---------- 앱 버전·자동 업데이트 ----------
 * 홈 화면 앱(특히 아이폰)은 이전 화면을 오래 붙잡고 있어서, 열릴 때·다시 볼 때 새 버전이 있으면 새로 엽니다. */
const APP_VERSION = (document.querySelector('meta[name="app-version"]') || {}).content || '';
function hardReload(v){
  // 주소를 바꿔 열어야 저장된 예전 화면 대신 새 화면을 받아옴
  const u = new URL(location.href); u.searchParams.set('v', v || Date.now()); location.replace(u.toString());
}
async function checkUpdate(){
  if(location.protocol === 'file:' || !APP_VERSION) return;
  try {
    const r = await fetch('index.html?t=' + Date.now(), {cache: 'no-store'}); if(!r.ok) return;
    const m = (await r.text()).match(/name="app-version" content="([^"]+)"/);
    if(!m || m[1] === APP_VERSION) return;
    if(sessionStorage.getItem('aptfee.upd') === m[1]) return;      // 같은 버전으로 반복 새로고침 방지
    if(ED || document.querySelector('.ov.open')) return;           // 입력 중이면 다음 기회에
    sessionStorage.setItem('aptfee.upd', m[1]);
    toast('새 버전으로 업데이트합니다'); setTimeout(() => hardReload(m[1]), 700);
  } catch(e){}
}
setTimeout(checkUpdate, 1500);
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') checkUpdate(); });
{ const f = document.querySelector('.foot'); if(f && APP_VERSION) f.insertAdjacentHTML('beforeend', `<div class="ver">버전 ${APP_VERSION}${isStandalone() ? ' · 홈 화면 앱' : ''}</div>`); }

/* ---------- 당겨서 새로고침 (홈 화면 앱 전용) ----------
 * 홈 화면에 추가한 앱에는 브라우저 기본 '당겨서 새로고침'이 없어서 직접 구현.
 * 일반 브라우저(Safari·Chrome)에서는 기본 기능과 겹치지 않도록 켜지 않습니다. */
function isStandalone(){
  const mq = q => window.matchMedia && matchMedia(q).matches;
  return navigator.standalone === true || mq('(display-mode: standalone)') || mq('(display-mode: fullscreen)') || mq('(display-mode: minimal-ui)');
}
(function pullToRefresh(){
  if(!isStandalone() || !(('ontouchstart' in window) || navigator.maxTouchPoints > 0)) return;
  document.documentElement.classList.add('standalone');
  const el = document.createElement('div');
  el.className = 'ptr'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="ptr-c"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></div><span class="ptr-t">당겨서 새로고침</span>';
  document.body.appendChild(el);
  const txt = el.querySelector('.ptr-t'), path = el.querySelector('path');
  const page = document.querySelector('.app');            // 손가락을 따라 함께 내려오는 화면
  const TH = 80, MAX = 140, IND = 64;                     // IND: 표시 영역 높이
  let y0 = null, dist = 0, busy = false, wasReady = false;
  const top = () => (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0) <= 0;
  const blocked = () => busy || document.querySelector('.ov.open, .viewer.open, .menu.open');
  const show = d => {
    // 화면을 d만큼 내리고, 벌어진 위쪽 공간 가운데에 표시
    page.style.transform = d ? `translateY(${d}px)` : '';
    el.style.transform = `translate(-50%, ${Math.round((d - IND) / 2)}px)`;
    el.style.opacity = Math.min(1, d / (TH * 0.7));
    const ready = d >= TH; el.classList.toggle('ready', ready);
    if(!busy) txt.textContent = ready ? '놓으면 새로고침' : '당겨서 새로고침';
  };
  const anim = on => { el.classList.toggle('anim', on); page.classList.toggle('ptr-anim', on); };
  const reset = () => { anim(true); dist = 0; show(0); setTimeout(() => anim(false), 260); };
  const opt = {passive: false, capture: true};
  document.addEventListener('touchstart', e => {
    y0 = (blocked() || !top() || e.touches.length !== 1) ? null : e.touches[0].clientY; dist = 0; wasReady = false;
  }, {passive: true, capture: true});
  document.addEventListener('touchmove', e => {
    if(y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if(dy <= 0){ if(dist) reset(); return; }
    if(!top() && dist === 0){ y0 = null; return; }
    // 고무줄처럼 당길수록 점점 강하게 버팀 (손가락 약 200px 당겨야 기준 도달)
    dist = MAX * (1 - Math.exp(-dy / 205));   // 처음(가벼움)과 묵직한 버전의 중간: 약 174px 당기면 새로고침 기준 도달
    if(!wasReady && dist >= TH && navigator.vibrate) navigator.vibrate(8);   // 기준을 넘는 순간 짧은 진동(안드로이드)
    wasReady = dist >= TH;
    if(e.cancelable) e.preventDefault();   // 화면 전체가 출렁이지 않도록
    show(dist);
  }, opt);
  const end = () => {
    if(y0 == null) return; y0 = null;
    if(dist >= TH){
      busy = true; path.setAttribute('d', 'M21 12a9 9 0 1 1-3-6.7M21 4v5h-5'); txt.textContent = '새로고침 중…';
      anim(true); el.classList.add('spin'); show(TH);
      setTimeout(() => hardReload(), 450);
    } else reset();
  };
  document.addEventListener('touchend', end, {capture: true});
  document.addEventListener('touchcancel', () => { if(y0 != null){ y0 = null; reset(); } }, {capture: true});
})();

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
setTimeout(ensureLatestAnalysis, 4000);
lastW = chartWidths();
