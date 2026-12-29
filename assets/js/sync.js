/* 기기 간 동기화: 비공개 GitHub 저장소에 데이터(JSON)와 영수증 이미지를 저장합니다.
 * - data/aptfee.json : 관리비 기록 전체 (월별 updated 시각·삭제 표시로 병합)
 * - receipts/YYYY-MM_<버전>.jpg : 영수증 이미지
 * 토큰과 저장소 정보는 이 브라우저(localStorage)에만 저장됩니다. */
'use strict';
const Sync = (() => {
  const CK = 'aptfee.sync';
  const DATA_PATH = 'data/aptfee.json';
  const IMG_DIR = 'receipts';
  const API = window.APT_GH_API || 'https://api.github.com';
  const cfg = () => { try { return JSON.parse(localStorage.getItem(CK)) || {}; } catch(e){ return {}; } };
  const ready = () => { const c = cfg(); return !!(c.token && c.repo); };
  let running = false, again = false, timer = null, lastOk = 0, applying = false;

  /* ---------- GitHub API ---------- */
  async function req(url, opt = {}, c = cfg()){
    let res;
    try {
      res = await fetch(url, {
        method: opt.method || 'GET', cache: 'no-store',
        headers: Object.assign({
          Authorization: `Bearer ${c.token}`,
          Accept: opt.accept || 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        }, opt.body ? {'Content-Type': 'application/json'} : {}),
        body: opt.body ? JSON.stringify(opt.body) : undefined,
      });
    } catch(e){ throw new Error('GitHub에 연결하지 못했습니다. 인터넷 연결을 확인하세요.'); }
    if(res.status === 401){ const e = new Error('편집 키(GitHub 토큰)가 올바르지 않거나 만료·회수되었습니다.'); e.status = 401; throw e; }
    if(res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub 요청 한도를 넘었습니다. 잠시 후 다시 시도하세요.');
    return res;
  }
  const contents = (path, c) => `${API}/repos/${(c || cfg()).repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const b64enc = str => {
    const bytes = new TextEncoder().encode(str); let bin = '';
    for(let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const b64dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), ch => ch.charCodeAt(0)));
  const blobToDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

  async function getData(){
    const res = await req(contents(DATA_PATH));
    if(res.status === 404) return {state: null, sha: null};
    if(!res.ok) throw new Error(await errMsg(res, '데이터를 읽지 못했습니다'));
    const j = await res.json();
    let text;
    if(j.content) text = b64dec(j.content);
    else { // 1MB 초과 파일은 raw로 다시 받기
      const r2 = await req(contents(DATA_PATH), {accept: 'application/vnd.github.raw+json'});
      text = await r2.text();
    }
    const o = JSON.parse(text);
    return {state: o.state || null, sha: j.sha};
  }
  async function putData(state, sha){
    const body = {message: `관리비 데이터 동기화 (${new Date().toLocaleString('ko-KR')})`, content: b64enc(JSON.stringify({app: 'aptfee', v: 1, updated: Date.now(), state}, null, 1))};
    if(sha) body.sha = sha;
    const res = await req(contents(DATA_PATH), {method: 'PUT', body});
    if(res.status === 409 || res.status === 422) return false; // 다른 기기가 먼저 저장함 → 다시 병합
    if(!res.ok) throw new Error(await errMsg(res, '데이터를 저장하지 못했습니다'));
    return true;
  }
  async function errMsg(res, base){
    let m = ''; try { m = (await res.json()).message || ''; } catch(e){}
    if(res.status === 404) return '저장소를 찾을 수 없거나 토큰에 이 저장소 권한이 없습니다.';
    if(res.status === 403) return '토큰에 이 저장소의 Contents 쓰기 권한이 없습니다.';
    return `${base} (${res.status}${m ? ': ' + m : ''})`;
  }

  /* ---------- merge ---------- */
  function merge(L, R){
    if(!R) return L;
    const out = {v: 1, items: L.items.map(i => ({...i})), months: {}, deleted: {}};
    const lt = L.titleUpdated || 0, rt = R.titleUpdated || 0;
    out.title = rt > lt ? R.title : L.title; out.titleUpdated = Math.max(lt, rt);
    (R.items || []).forEach(it => { if(it && it.name && !out.items.some(i => i.name === it.name)) out.items.push({name: it.name, group: it.group}); });
    const Lm = L.months || {}, Rm = R.months || {}, Ld = L.deleted || {}, Rd = R.deleted || {};
    const keys = new Set([...Object.keys(Lm), ...Object.keys(Rm), ...Object.keys(Ld), ...Object.keys(Rd)]);
    keys.forEach(k => {
      const a = Lm[k], b = Rm[k];
      const best = a && b ? ((b.updated || 0) > (a.updated || 0) ? b : a) : (a || b);
      const del = Math.max(Ld[k] || 0, Rd[k] || 0);
      if(best && (best.updated || 0) >= del) out.months[k] = best;
      else if(del) out.deleted[k] = del;
    });
    // 저장된 종합 분석: 월별로 더 나중에 만든 것을 남기고, 지워진 달의 분석은 버림
    const La = L.analyses || {}, Ra = R.analyses || {};
    const ak = new Set([...Object.keys(La), ...Object.keys(Ra)]);
    if(ak.size){ out.analyses = {}; ak.forEach(k => { if(!out.months[k]) return; const a = La[k], b = Ra[k]; out.analyses[k] = a && b ? ((b.at || 0) > (a.at || 0) ? b : a) : (a || b); }); }
    return out;
  }
  const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v);
  const same = (a, b) => canon(a) === canon(b);

  /* ---------- images ---------- */
  const imgName = (k, m) => `${k}_${m.imgv || 0}.jpg`;
  async function listImages(){
    const res = await req(contents(IMG_DIR));
    if(res.status === 404) return [];
    if(!res.ok) throw new Error(await errMsg(res, '이미지 목록을 읽지 못했습니다'));
    const j = await res.json();
    return Array.isArray(j) ? j.filter(f => f.type === 'file') : [];
  }
  async function syncImages(){
    const remote = await listImages();
    const have = new Map(remote.map(f => [f.name, f]));
    const want = new Map();
    Object.entries(S.months).forEach(([k, m]) => { if(m.img) want.set(imgName(k, m), k); });
    for(const [name, k] of want){
      if(have.has(name)) continue;
      const d = await IDB.get(k);
      if(!d) continue; // 이 기기에 원본이 없으면 다른 기기가 올림
      const res = await req(contents(`${IMG_DIR}/${name}`), {method: 'PUT', body: {message: `영수증 이미지 ${k}`, content: d.slice(d.indexOf(',') + 1)}});
      if(!res.ok && res.status !== 422) throw new Error(await errMsg(res, '이미지를 올리지 못했습니다'));
    }
    for(const f of remote){
      if(want.has(f.name) || !/^\d{4}-\d{2}_\d+\.jpg$/.test(f.name)) continue;
      const res = await req(contents(`${IMG_DIR}/${f.name}`), {method: 'DELETE', body: {message: `영수증 이미지 삭제 ${f.name}`, sha: f.sha}});
      if(!res.ok && res.status !== 404 && res.status !== 409 && res.status !== 422) throw new Error(await errMsg(res, '이미지를 정리하지 못했습니다'));
    }
  }
  async function fetchImage(k){
    if(!ready()) return null;
    const m = S.months[k]; if(!m || !m.img) return null;
    try {
      const res = await req(contents(`${IMG_DIR}/${imgName(k, m)}`), {accept: 'application/vnd.github.raw+json'});
      if(!res.ok) return null;
      const d = await blobToDataURL(new Blob([await res.arrayBuffer()], {type: 'image/jpeg'}));
      IDB.put(k, d).catch(() => {});
      return d;
    } catch(e){ return null; }
  }

  /* ---------- run ---------- */
  function status(state, text, title){
    const el = document.getElementById('syncChip'); if(!el) return;
    el.hidden = !ready();
    el.dataset.state = state;
    el.querySelector('span').textContent = text;
    el.title = title || text;
  }
  const hhmm = t => new Date(t).toLocaleTimeString('ko-KR', {hour: '2-digit', minute: '2-digit'});
  async function run(){
    if(!ready()) { status('off', ''); return; }
    if(running){ again = true; return; }
    running = true; status('busy', '동기화 중…');
    try {
      for(let attempt = 0; attempt < 4; attempt++){
        const {state: remote, sha} = await getData();
        const merged = merge(S, remote);
        if(!same(merged, S)){
          applying = true; S = merged; save(); applying = false;
          if(!ED) renderAll();
        }
        if(remote && same(stripForCompare(remote), stripForCompare(merged))) break; // 이미 같으면 저장 생략
        if(await putData(merged, sha)) break;
        if(attempt === 3) throw new Error('다른 기기와 동시에 저장되어 동기화하지 못했습니다. 잠시 후 다시 시도하세요.');
      }
      await syncImages();
      try { await syncConfig(); } catch(e){ console.warn('[sync:config]', e); }
      lastOk = Date.now();
      let pubErr = null;
      try { await publish(); } catch(e){ pubErr = e.message; console.warn('[sync:public]', e); }
      if(pubErr) status('warn', `동기화됨 ${hhmm(lastOk)} · 공개 보기 갱신 실패`, pubErr);
      else status('ok', `동기화됨 ${hhmm(lastOk)}`);
    } catch(e){
      applying = false;
      if(e.status === 401){ revoke('편집 키가 만료되었거나 회수되었습니다.'); return {error: e.message}; }
      status('err', '동기화 오류', e.message);
      console.warn('[sync]', e);
      return {error: e.message};
    } finally {
      running = false;
      if(again){ again = false; setTimeout(run, 300); }
    }
    return {ok: true};
  }
  const stripForCompare = s => ({title: s.title, titleUpdated: s.titleUpdated || 0, items: s.items, months: s.months, deleted: s.deleted || {}, analyses: s.analyses || {}});
  function schedule(){
    if(applying || !ready()) return;
    clearTimeout(timer); status('busy', '동기화 대기…');
    timer = setTimeout(run, 1500);
  }

  /* ---------- public read-only snapshot ---------- */
  const PUB_PATH = 'data/latest.json';
  function defaultPub(){
    const h = location.hostname.match(/^([\w-]+)\.github\.io$/i), seg = location.pathname.split('/').filter(Boolean)[0];
    return h && seg && !/\.html?$/.test(seg) ? `${h[1]}/${seg}` : 'jihoonslab/saeddm_mng_fee';
  }
  const pubRepo = c => c.pub === '' ? null : (c.pub || defaultPub());
  function snapshot(st){
    const months = {};
    Object.keys(st.months).sort().forEach(k => { const m = st.months[k]; months[k] = {vals: m.vals, ...(m.receipt ? {receipt: m.receipt} : {}), ...(m.updated ? {updated: m.updated} : {})}; });
    return {title: st.title, titleUpdated: st.titleUpdated || 0, items: st.items.map(i => ({name: i.name, group: i.group})), months, deleted: st.deleted || {}, ...(st.analyses ? {analyses: st.analyses} : {})};
  }
  async function publish(){
    const c = cfg(), repo = pubRepo(c);
    if(!repo) return 'off';
    const pc = {...c, repo}, url = contents(PUB_PATH, pc);
    const hint = ` 토큰에 ${repo} 저장소의 Contents 쓰기 권한을 추가하세요.`;
    const res = await req(url, {}, pc);
    let sha = null, curState = null;
    if(res.ok){ const j = await res.json(); sha = j.sha; try { curState = JSON.parse(b64dec(j.content || '')).state; } catch(e){} }
    else if(res.status !== 404) throw new Error((await errMsg(res, '공개 데이터를 읽지 못했습니다')) + hint);
    const snap = snapshot(S);
    if(curState && same(curState, snap)) return 'same';
    const body = {message: `공개 보기 데이터 갱신 (${new Date().toLocaleString('ko-KR')})`, content: b64enc(JSON.stringify({app: 'aptfee', v: 1, updated: Date.now(), state: snap}, null, 1))};
    if(sha) body.sha = sha;
    const r2 = await req(url, {method: 'PUT', body}, pc);
    if(r2.status === 409) return 'later';
    if(!r2.ok) throw new Error((r2.status === 404 || r2.status === 403 ? '공개 보기 저장소에 쓸 권한이 없습니다.' : await errMsg(r2, '공개 데이터를 올리지 못했습니다')) + hint);
    return 'updated';
  }

  /* ---------- 공유 설정 (Gemini 키) ---------- */
  const CONF_PATH = 'config/app.json';
  async function getConfig(){
    const res = await req(contents(CONF_PATH));
    if(res.status === 404) return {conf: null, sha: null};
    if(!res.ok) throw new Error(await errMsg(res, '공유 설정을 읽지 못했습니다'));
    const j = await res.json(); let conf = null;
    try { conf = JSON.parse(b64dec(j.content || '')); } catch(e){}
    return {conf, sha: j.sha};
  }
  async function putConfig(conf, sha){
    const body = {message: '앱 공유 설정 갱신', content: b64enc(JSON.stringify(conf, null, 1))};
    if(sha) body.sha = sha;
    const res = await req(contents(CONF_PATH), {method: 'PUT', body});
    if(res.status === 409 || res.status === 422) return false;
    if(!res.ok) throw new Error(await errMsg(res, '공유 설정을 저장하지 못했습니다'));
    return true;
  }
  // g: {key, model} 저장 / null 삭제
  async function pushAIConfig(g){
    if(!ready()) return;
    for(let i = 0; i < 3; i++){
      const {conf, sha} = await getConfig();
      const next = {...(conf || {}), gemini: g ? {key: g.key, model: g.model || null, updated: Date.now()} : {key: null, cleared: Date.now()}};
      if(await putConfig(next, sha)) return;
    }
    throw new Error('다른 기기와 동시에 저장되어 공유하지 못했습니다');
  }
  async function syncConfig(){
    const {conf, sha} = await getConfig();
    const local = aiCfg(), g = conf && conf.gemini;
    if(g && g.key){
      if(local.key !== g.key || (g.model && local.model !== g.model)){
        localStorage.setItem(AIK, JSON.stringify({...local, key: g.key, model: g.model || local.model, models: local.key === g.key ? local.models : null}));
        updateAIBtn(false);
      }
    } else if(g && g.cleared){
      if(local.key){ localStorage.removeItem(AIK); updateAIBtn(false); }
    } else if(local.key){
      // 공유 설정이 아직 없으면 이 기기의 키를 편집자 공용으로 올림
      await putConfig({...(conf || {}), gemini: {key: local.key, model: local.model || null, updated: Date.now()}}, sha);
    }
  }

  /* ---------- 권한 확인·회수 ---------- */
  async function verify(){
    if(!ready()) return true;
    try {
      const res = await req(`${API}/repos/${cfg().repo}`);
      if(res.status === 404){ revoke('편집 권한이 회수되었습니다.'); return false; }
      if(res.ok){ const j = await res.json(); if(j.permissions && j.permissions.push === false){ revoke('편집 권한이 회수되었습니다.'); return false; } }
    } catch(e){
      if(e.status === 401){ revoke('편집 키가 만료되었거나 회수되었습니다.'); return false; }
      // 오프라인 등은 기존 권한 유지
    }
    return true;
  }
  async function clearLocalSecrets(){
    localStorage.removeItem(CK); localStorage.removeItem(AIK);
    try { await IDB.clear(); } catch(e){}
  }
  async function revoke(msg){
    await clearLocalSecrets(); status('off', '');
    toast(msg + ' 보기 전용으로 전환합니다.');
    setTimeout(() => location.reload(), 1800);
  }
  async function logout(){
    if(!confirm('이 기기의 편집 권한을 해제할까요? 편집 키와 AI 인식 키가 이 기기에서 삭제되고 보기 전용으로 바뀝니다. 저장소의 데이터는 그대로 남습니다.')) return;
    await clearLocalSecrets(); close();
    toast('편집 권한을 해제했습니다'); setTimeout(() => location.reload(), 800);
  }

  /* ---------- settings UI ---------- */
  async function testPub(c){
    const res = await req(`${API}/repos/${c.repo}`, {}, c);
    const j = res.ok ? await res.json() : null;
    if(!j || (j.permissions && j.permissions.push === false)) throw new Error(`공개 보기 저장소(${c.repo})에 쓸 권한이 없습니다. 토큰에 이 저장소의 Contents 쓰기 권한을 추가하거나, ‘공개 보기’를 끄세요.`);
  }
  async function test(c){
    const res = await req(`${API}/repos/${c.repo}`, {}, c);
    if(res.status === 404) throw new Error('저장소를 찾을 수 없거나 토큰에 이 저장소 권한이 없습니다.');
    if(!res.ok) throw new Error(await errMsg(res, '저장소를 확인하지 못했습니다'));
    const j = await res.json();
    if(j.permissions && j.permissions.push === false) throw new Error('토큰에 이 저장소의 쓰기 권한이 없습니다.');
    if(!j.private && !confirm('이 저장소는 공개(public) 저장소입니다. 관리비 기록과 영수증 이미지가 누구에게나 공개됩니다. 계속할까요?')) throw new Error('비공개 저장소를 사용하세요.');
    return j;
  }
  function open(){
    const c = cfg();
    $('#syRepo').value = c.repo || 'jihoonslab/saeddm_mng_fee_data';
    $('#syToken').value = c.token || ''; $('#syToken').type = 'password'; $('#syTokenShow').textContent = '보기';
    $('#syMsg').className = 'hint'; $('#syMsg').textContent = c.token ? (lastOk ? `마지막 동기화 ${hhmm(lastOk)}` : '') : '';
    $('#syPubOn').checked = c.pub !== ''; $('#syPub').value = c.pub || defaultPub(); $('#syPub').disabled = c.pub === '';
    const connected = ready();
    $('#syTitle').textContent = connected ? '편집 권한·동기화 설정' : '편집 권한 연결';
    $('#sySave').textContent = connected ? '저장하고 동기화' : '연결';
    $('#syOff').hidden = !connected;
    $('#syAdv').open = false;
    $('#syncSet').classList.add('open');
  }
  const close = () => $('#syncSet').classList.remove('open');
  function wire(){
    $('#syncSet').addEventListener('click', e => { if(e.target.id === 'syncSet' || e.target.closest('[data-close-sync]')) close(); });
    $('#syTokenShow').onclick = () => { const t = $('#syToken'); t.type = t.type === 'password' ? 'text' : 'password'; $('#syTokenShow').textContent = t.type === 'password' ? '보기' : '숨기기'; };
    $('#sySave').onclick = async () => {
      const repo = $('#syRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
      const token = $('#syToken').value.trim(), m = $('#syMsg');
      if(!/^[\w.-]+\/[\w.-]+$/.test(repo)){ m.className = 'hint warn'; m.textContent = '저장소는 "계정/저장소이름" 형식으로 입력하세요.'; return; }
      if(!token){ m.className = 'hint warn'; m.textContent = 'GitHub 토큰을 입력하세요.'; return; }
      m.className = 'hint'; m.textContent = '저장소와 권한을 확인하는 중…';
      const pubOn = $('#syPubOn').checked;
      const pub = pubOn ? $('#syPub').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '') : '';
      if(pubOn && !/^[\w.-]+\/[\w.-]+$/.test(pub)){ m.className = 'hint warn'; m.textContent = '공개 보기 저장소는 "계정/저장소이름" 형식으로 입력하세요.'; return; }
      try { await test({repo, token}); if(pubOn) await testPub({repo: pub, token}); }
      catch(e){ m.className = 'hint warn'; m.textContent = e.message; return; }
      localStorage.setItem(CK, JSON.stringify({repo, token, pub}));
      m.textContent = '연결됨 · 데이터를 맞추는 중…';
      const r = await run();
      if(r && r.error){ m.className = 'hint warn'; m.textContent = r.error; return; }
      close(); toast('편집 권한을 연결했습니다');
      if(document.body.classList.contains('view-only')) setTimeout(() => location.reload(), 800);
    };
    $('#syOff').onclick = logout;
    $('#syncChip').onclick = () => {
      const el = $('#syncChip');
      if(['warn','err'].includes(el.dataset.state) && el.title) toast(el.title); // 폰에서도 오류 이유를 볼 수 있게
      run();
    };
    $('#syPubOn').onchange = e => { $('#syPub').disabled = !e.target.checked; };
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && ready() && Date.now() - lastOk > 30000) run(); });
    window.addEventListener('online', () => { if(ready()) run(); });
  }
  return {ready, run, schedule, fetchImage, open, wire, merge, pushAIConfig, logout, verify, get applying(){ return applying; }};
})();
window.Sync = Sync;
Sync.wire();
if(Sync.ready()) Sync.verify().then(ok => { if(ok) Sync.run(); });
