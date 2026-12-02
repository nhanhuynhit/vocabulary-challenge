/* ---------- utilities ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const shuffle = a => { a=[...a]; for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
const pick = a => a[Math.floor(Math.random()*a.length)];
const norm = s => String(s).toLowerCase().replace(/[’`]/g,"'").replace(/\s+/g," ").trim();
const today = () => { const d=new Date(); return Math.round(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5); };
const fmtDay = n => { const d=new Date(n*864e5); return String(d.getUTCDate()).padStart(2,"0")+"/"+String(d.getUTCMonth()+1).padStart(2,"0"); };
const WEEKDAY = ["CN","T2","T3","T4","T5","T6","T7"];
const wdOf = n => new Date(n*864e5).getUTCDay();
const SPK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>`;
const speakBtn = (t, cls="") => `<button class="speak ${cls}" data-say="${esc(t)}" aria-label="Nghe phát âm: ${esc(t)}" title="Nghe phát âm">${SPK}</button>`;
const exHtml = s => esc(s).replace(/\*(.+?)\*/g, '<em class="hl">$1</em>');
const LEVELS = ["A1 · Dễ","A2 · Vừa","B1 · Khó hơn"];
const KIND_CLS = {"đồng nghĩa":"syn","gần nghĩa":"syn","trái nghĩa":"ant","cụm từ":"col","liên quan":"rel","dễ nhầm":"warn","lưu ý":"warn"};
const exPlain = s => String(s).replace(/\*/g,"");
const marked = s => (String(s).match(/\*(.+?)\*/)||[])[1] || "";

/* spaced-repetition intervals (days) by box */
const INTERVAL = [0,1,3,7,14,30,60];
const MAX_BOX = 6, STRONG = 5;

/* ---------- data ---------- */
let DATA = null, LESSONS = [], WORDS = {}, WEEKS = [];
function buildIndex(d){
  DATA = d; WEEKS = d.weeks; LESSONS = d.lessons;
  LESSONS.forEach(l => l.words = l.words.map(r => {
    const exs = (r[8]||[]).map((e,i) => ({lv:i, en:e[0], vi:e[1]}));
    const w = {w:r[0], ipa:r[1], pos:r[2], vi:r[3], f:r[4],
      forms: r[5] ? {v2:r[5][0], v3:r[5][1], irr:!!r[5][2], ipa2:r[5][3]||"", ipa3:r[5][4]||""} : null,
      fam:(r[6]||[]).map(x=>({form:x[0],pos:x[1],vi:x[2],ipa:x[3]||""})),
      rel:(r[7]||[]).map(x=>({form:x[0],kind:x[1],vi:x[2],ipa:x[3]||""})),
      exs, ex:(exs[1]||exs[0]).en, exvi:(exs[1]||exs[0]).vi, lesson:l.id};
    WORDS[w.w] = w; return w;
  }));
}
const lessonById = id => LESSONS.find(l => l.id===id) || LESSONS[0];

/* ---------- progress state ---------- */
const fresh = () => ({v:1, t:0, cur:"w1d1", done:{}, seen:{}, srs:{}, known:{}, streak:{n:0,last:null,fz:0},
  badges:{}, rv:0, best:0, perfect:0, spoke:0, top3:0});
let LS_KEY = "vc-progress-guest";
function loadLocal(){ try{ const s = localStorage.getItem(LS_KEY); return s ? JSON.parse(s) : null; }catch(e){ return null; } }
let P = fresh();
/* combine two progress records without ever losing learned words or finished lessons */
function mergeProgress(a, b){
  const m = Object.assign(fresh(), (a.t||0) >= (b.t||0) ? a : b);
  m.t = Math.max(a.t||0, b.t||0);
  m.done = Object.assign({}, b.done, a.done);
  for (const id in b.done) if (a.done && a.done[id] != null) m.done[id] = Math.min(a.done[id], b.done[id]);
  m.seen = {};
  for (const id of new Set([...Object.keys(a.seen||{}), ...Object.keys(b.seen||{})]))
    m.seen[id] = [...new Set([...((a.seen||{})[id]||[]), ...((b.seen||{})[id]||[])])];
  m.srs = Object.assign({}, b.srs);
  for (const w in (a.srs||{})){
    const x = a.srs[w], y = m.srs[w];
    if (!y || x[1] > y[1] || (x[1]===y[1] && x[0] > y[0])) m.srs[w] = x;
  }
  m.known = Object.assign({}, b.known, a.known);
  m.badges = Object.assign({}, b.badges, a.badges);
  for (const id in (b.badges||{})) if (a.badges && a.badges[id] != null) m.badges[id] = Math.min(a.badges[id], b.badges[id]);
  for (const k of ["rv","best","perfect","spoke","top3"]) m[k] = Math.max(a[k]||0, b[k]||0);
  const sa = a.streak||{n:0,last:null}, sb = b.streak||{n:0,last:null};
  m.streak = (sa.last||0) > (sb.last||0) ? sa : (sb.last||0) > (sa.last||0) ? sb : (sa.n >= sb.n ? sa : sb);
  return m;
}

/* ---------- account + cloud storage (Supabase) ---------- */
const SB = window.VC_SUPABASE;
let MY_ID = null, ME = null, BOARD = null, PROFILES = {}, online = false;
let writing = false, pendingWrite = false, saveTimer = null, lastBoard = "", boardWrite = Promise.resolve();

function save(){
  P.t = Date.now();
  try{ localStorage.setItem(LS_KEY, JSON.stringify(P)); }catch(e){}
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 700);
}
async function flush(){
  if (!MY_ID) return;
  if (writing){ pendingWrite = true; return; }
  writing = true;
  try{
    const { error } = await SB.from("progress").upsert({user_id: MY_ID, data: P, updated_at: new Date().toISOString()});
    if (error) throw error;
    online = true; setSave("cloud"); writeBoard();
  }catch(e){
    LAST_ERR = e; console.error("[Vocabulary Challenge] Không lưu được tiến độ:", e);
    setSave("retry");
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, 15000);
  }
  writing = false;
  if (pendingWrite){ pendingWrite = false; flush(); }
}
let LAST_ERR = null;
/* turn a Supabase / network error into a reason the learner (or the site owner) can act on */
function explainError(e){
  const msg = String((e && (e.message || e.details || e.hint)) || e || ""), code = String((e && e.code) || "");
  if (code === "42P01" || code === "PGRST205" || /does not exist|could not find the table|schema cache/i.test(msg))
    return "Máy chủ chưa có bảng dữ liệu. Chủ trang cần chạy tệp supabase/schema.sql trong Supabase → SQL Editor.";
  if (code === "42501" || /row-level security|permission denied/i.test(msg))
    return "Máy chủ từ chối ghi dữ liệu (quy tắc bảo mật). Chủ trang cần chạy lại tệp supabase/schema.sql.";
  if (/invalid api key|no api key|jwt|apikey/i.test(msg) || code === "PGRST301")
    return "Khóa kết nối Supabase không đúng. Chủ trang cần kiểm tra SUPABASE_ANON_KEY trong js/config.js.";
  if (/failed to fetch|networkerror|load failed|network request failed|timeout/i.test(msg) || (e instanceof TypeError))
    return navigator.onLine === false
      ? "Thiết bị đang mất mạng. Tiến độ tạm lưu trên máy này và sẽ tự đồng bộ khi có mạng."
      : "Không kết nối được máy chủ (mạng bị chặn, hoặc dự án Supabase đang tạm dừng). Tiến độ tạm lưu trên máy này.";
  return "Chưa lưu được lên máy chủ" + (msg ? ` (${msg.slice(0, 120)})` : "") + ". Tiến độ tạm lưu trên máy này.";
}
function setSave(mode){
  const el = $("#save-status"); if (!el) return;
  el.className = "save" + (mode==="cloud" ? " cloud" : mode==="retry" ? " warn" : "");
  const text = mode==="cloud" ? "Tiến độ được lưu vào tài khoản của bạn" :
    mode==="loading" ? "Đang tải tiến độ…" : explainError(LAST_ERR);
  el.querySelector("span").textContent = text;
  el.title = mode==="retry" && LAST_ERR ? "Chi tiết lỗi: " + (LAST_ERR.code ? LAST_ERR.code + " · " : "") + (LAST_ERR.message || LAST_ERR) : "";
}
window.addEventListener("online", () => { if (MY_ID && !online) flush(); });
function avatarFor(id, name){
  const colors = ["#22A262","#2F80ED","#F2A20C","#7C5CE0","#E5484D","#0F9D9A"];
  let h = 0; for (const c of String(id)) h = (h*31 + c.charCodeAt(0)) >>> 0;
  const ini = (String(name||"").trim().split(/\s+/).filter(Boolean).map(x => x[0]).slice(-2).join("") || "?").toUpperCase().replace(/[<>&"']/g, "");
  return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="40" fill="${colors[h % colors.length]}"/><text x="40" y="51" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${ini}</text></svg>`);
}
function showSetup(){
  panel.className = "panel";
  panel.innerHTML = `<div class="empty"><h2>Chưa kết nối máy chủ</h2><p>Mở tệp <b>js/config.js</b> và điền <b>SUPABASE_URL</b>, <b>SUPABASE_ANON_KEY</b> theo hướng dẫn trong README.md, rồi tải lại trang.</p></div>`;
}
async function startSession(){
  if (!SB){ showSetup(); return false; }
  const { data: { session } } = await SB.auth.getSession();
  if (!session){ location.replace("login.html"); return false; }
  MY_ID = session.user.id;
  LS_KEY = "vc-progress-" + MY_ID;
  P = Object.assign(fresh(), loadLocal() || {});
  const meta = session.user.user_metadata || {};
  let { data: prof, error: profErr } = await SB.from("profiles").select("display_name, avatar_url, ref_code").eq("id", MY_ID).maybeSingle();
  // Máy chủ chưa chạy schema có mã giới thiệu: đọc như cũ
  if (profErr) ({ data: prof } = await SB.from("profiles").select("display_name, avatar_url").eq("id", MY_ID).maybeSingle());
  const name = (prof && prof.display_name) || meta.full_name || meta.name || (session.user.email || "").split("@")[0];
  ME = {id: MY_ID, email: session.user.email || "", name, avatarUrl: (prof && prof.avatar_url) || meta.avatar_url || avatarFor(MY_ID, name), refCode: (prof && prof.ref_code) || "", refCount: null};
  if (ME.refCode) countReferrals();
  PROFILES[MY_ID] = {name: ME.name, avatarUrl: ME.avatarUrl};
  const { data: row, error } = await SB.from("progress").select("data").eq("user_id", MY_ID).maybeSingle();
  if (!error && row && row.data) P = mergeProgress(P, row.data);
  online = !error;
  if (error){ LAST_ERR = error; console.error("[Vocabulary Challenge] Không đọc được tiến độ:", error); }
  SB.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT") location.replace("login.html"); });
  SB.channel("board-changes").on("postgres_changes", {event:"*", schema:"public", table:"board"}, () => scheduleBoard()).subscribe();
  return true;
}
async function countReferrals(){
  const { count, error } = await SB.from("profiles").select("id", {count:"exact", head:true}).eq("referred_by", MY_ID);
  if (!error && typeof count === "number"){ ME.refCount = count; renderMe(); }
}
function inviteLink(){ return new URL("login.html?ref=" + encodeURIComponent(ME.refCode), location.href).href; }
async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; }
  catch (_){
    const t = Object.assign(document.createElement("textarea"), {value: text}); t.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (_){}
    t.remove(); return ok;
  }
}
let boardTimer = null;
function scheduleBoard(){ clearTimeout(boardTimer); boardTimer = setTimeout(loadBoard, 800); }
async function loadBoard(){
  if (!SB || !MY_ID) return;
  const { data, error } = await SB.from("board").select("*").order("learned", {ascending:false}).limit(500);
  if (error){ BOARD = BOARD || []; }
  else BOARD = data.map(r => ({id:r.user_id, learned:r.learned, strong:r.strong, lessons:r.lessons, streak:{n:r.streak_n, last:r.streak_last}, t:Date.parse(r.updated_at),
    wk:r.week_start||0, wl:r.week_learned||0, wls:r.week_lessons||0, bd:r.badges||0}));
  const ids = BOARD.map(r => r.id).filter(id => !PROFILES[id]);
  if (ids.length){
    const { data: ps } = await SB.from("profiles").select("id, display_name, avatar_url").in("id", ids);
    (ps||[]).forEach(p => { PROFILES[p.id] = {name: p.display_name || "", avatarUrl: p.avatar_url || avatarFor(p.id, p.display_name)}; });
  }
  BOARD.forEach(r => { if (!PROFILES[r.id]) PROFILES[r.id] = {name:"", avatarUrl: avatarFor(r.id, "")}; });
  renderMe();
  if (tab==="rank" && !view) renderRank();
}

/* Chuỗi ngày học có "ngày nghỉ phép": bỏ đúng 1 ngày thì chuỗi vẫn giữ, tối đa 1 lần mỗi 7 ngày. */
const REST_GAP = 7;
let STREAK_SAVED = false;   // true khi lần học vừa rồi đã dùng ngày nghỉ phép để giữ chuỗi
const restReady = (st, t=today()) => !st.fz || st.fz <= t - REST_GAP;
function streakAlive(st, t=today()){
  if (!st || !st.last) return false;
  const g = t - st.last;
  return g <= 1 || (g === 2 && restReady(st, t));
}
const streakNow = () => streakAlive(P.streak) ? P.streak.n : 0;
function touchStreak(){
  const t = today(), st = P.streak;
  if (st.last === t) return;
  const g = st.last ? t - st.last : 99;
  if (g === 1) P.streak = {n: st.n + 1, last: t, fz: st.fz || 0};
  else if (g === 2 && restReady(st, t)){ P.streak = {n: st.n + 1, last: t, fz: t - 1}; STREAK_SAVED = true; }
  else P.streak = {n: 1, last: t, fz: st.fz || 0};
  P.best = Math.max(P.best || 0, P.streak.n);
}
const learnedWords = () => Object.keys(P.srs).filter(w => WORDS[w]);
const dueWords = (day=today()) => learnedWords().filter(w => P.srs[w][1] <= day);
function grade(w, ok){
  const t = today(); let [box, , learned] = P.srs[w] || [0,t,t];
  box = ok ? Math.min(MAX_BOX, box+1) : 1;
  P.srs[w] = [box, t + INTERVAL[box], learned];
}

/* ---------- speech: the best English voice this device offers, or the learner's own choice ---------- */
const VOICE_KEY = "vc-voice", RATE_KEY = "vc-rate";
let VOICES = [];
function prefGet(k, d){ try{ return localStorage.getItem(k) || d; }catch(e){ return d; } }
function prefSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
/* higher is better: natural / neural / premium voices first, then well-known clear voices, US English before other accents */
function voiceScore(v){
  const n = v.name;
  let sc = 0;
  if (/^en[-_]US/i.test(v.lang)) sc += 30; else if (/^en[-_](GB|AU|CA|IE|NZ)/i.test(v.lang)) sc += 18; else if (/^en/i.test(v.lang)) sc += 8;
  if (/natural|neural/i.test(n)) sc += 60;
  if (/premium|enhanced/i.test(n)) sc += 45;
  if (/^Google (US|UK) English/i.test(n)) sc += 40;
  if (/\b(Aria|Jenny|Guy|Ava|Samantha|Allison|Susan|Zoe|Evan|Nathan|Joelle|Tom|Serena|Daniel|Karen|Moira)\b/i.test(n)) sc += 20;
  if (/\b(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Junior|Ralph|Fred|Kathy|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley)\b/i.test(n)) sc -= 80;
  return sc;
}
function loadVoices(){
  try{
    VOICES = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)).sort((a,b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name));
  }catch(e){ VOICES = []; }
  fillVoiceMenu();
}
try{ loadVoices(); speechSynthesis.addEventListener("voiceschanged", loadVoices); }catch(e){}
function pickVoice(){
  const want = prefGet(VOICE_KEY, "");
  return (want && VOICES.find(v => v.voiceURI === want)) || VOICES[0] || null;
}
function utter(text){
  if (!VOICES.length) loadVoices();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice();
  if (v){ u.voice = v; u.lang = v.lang; } else u.lang = "en-US";
  u.rate = parseFloat(prefGet(RATE_KEY, "0.9")) || .9;
  return u;
}
function say(text){
  try{ dlgStop(); speechSynthesis.cancel(); speechSynthesis.speak(utter(text)); }catch(e){}
}
function fillVoiceMenu(){
  const sel = document.getElementById("mm-voice"); if (!sel) return;
  const cur = (pickVoice() || {}).voiceURI || "";
  sel.textContent = "";
  if (!VOICES.length){ sel.append(new Option("Giọng mặc định của trình duyệt", "")); sel.disabled = true; return; }
  sel.disabled = false;
  VOICES.forEach((v, i) => {
    const tag = /natural|neural|premium|enhanced/i.test(v.name) ? " · tự nhiên" : "";
    const accent = /^en[-_]US/i.test(v.lang) ? "Mỹ" : /^en[-_]GB/i.test(v.lang) ? "Anh" : /^en[-_]AU/i.test(v.lang) ? "Úc" : v.lang;
    sel.append(new Option((i === 0 ? "★ " : "") + v.name.replace(/^Microsoft |^Google /, "").replace(/ - English.*$/, "") + " (" + accent + ")" + tag, v.voiceURI));
  });
  sel.value = cur;
  const r = document.getElementById("mm-rate"); if (r) r.value = prefGet(RATE_KEY, "0.9");
}

/* ---------- header ---------- */
function renderStats(){
  const due = dueWords().length;
  const nL = learnedWords().length;
  $("#st-learned").textContent = nL;
  $("#rt-n").textContent = nL;
  const pct = nL/2000*100;
  $("#rt-pct").textContent = (pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct)) + "%";
  $("#rt-bar").style.width = Math.max(nL ? 1.5 : 0, pct) + "%";
  $("#st-due").textContent = due;
  $("#st-streak").textContent = streakNow();
  const b = $("#tab-due"); b.hidden = !due; b.textContent = due;
}

/* ---------- routing ---------- */
const panel = $("#panel");
let tab = "lesson", view = null;
function setTab(t){
  tab = t; view = null;
  if (t==="rank") loadBoard();
  document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", b.dataset.tab===t));
  rerender();
}
function rerender(){
  renderStats();
  if (view) return;
  if (tab==="lesson") renderLesson();
  else if (tab==="recall") renderRecallHome();
  else if (tab==="rank") renderRank();
  else if (tab==="help") renderHelp();
  else renderPlan();
}


/* ---------- icons ---------- */
const ic = (p, cls="") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const I = {
  cal: ic('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>'),
  chev: ic('<path d="m9 6 6 6-6 6"/>', "chev"),
  check: ic('<path d="m5 12 5 5L20 7"/>'),
  book: ic('<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>'),
  chat: ic('<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.5A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>'),
  head: ic('<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/>'),
  layers: ic('<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>'),
  bulb: ic('<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z"/>'),
  bolt: ic('<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>'),
  arrow: ic('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  play: ic('<path d="m9 6 6 6-6 6"/>'),
  clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')
};
const SPARKLES = `<svg class="deco" viewBox="0 0 120 90" aria-hidden="true">
  <circle cx="78" cy="44" r="34" fill="#EAF6EE"/><circle cx="96" cy="26" r="16" fill="#FFF3C4"/>
  <path d="M30 16l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#FFC21A"/><path d="M104 58l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#FFC21A"/>
  <path d="M60 64l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z" fill="#7CCB9C"/>
  <text x="78" y="56" text-anchor="middle" font-family="Nunito, sans-serif" font-weight="900" font-size="34" fill="#22A262">Aa</text></svg>`;

/* ---------- lesson tab ---------- */
let sel = null, selFam = null, pickWeek = null, famOpen = false;
// Bài tập nhanh: lưu câu trả lời theo từng bài (trong phiên học), để xem lại câu đã làm
const QS = {};
const quickState = L => QS[L.id] || (QS[L.id] = {i: 0, items: []});
const WEEKDAY_FULL = ["Chủ nhật","Thứ hai","Thứ ba","Thứ tư","Thứ năm","Thứ sáu","Thứ bảy"];
function renderToday(){
  const t = today(), now = new Date(), due = dueWords().length, hasWords = learnedWords().length > 0;
  const learnedToday = Object.values(P.done).some(d => d === t);
  const next = LESSONS.find(l => !P.done[l.id]);
  const st = P.streak, alive = streakAlive(st, t), n = alive ? st.n : 0, studied = st.last === t;
  const tasks = [
    { done: hasWords && !due, off: !hasWords,
      title: due ? `Ôn ${due} từ đến hạn` : hasWords ? "Đã ôn xong các từ đến hạn" : "Ôn từ đến hạn",
      sub: due ? `khoảng ${Math.max(2, Math.round(due * 0.4))} phút · ôn trước để không quên` : hasWords ? "Tuyệt! Không còn từ nào chờ ôn." : "Sẽ có từ cần ôn từ ngày mai, sau bài học đầu tiên.",
      btn: due ? `<button class="btn sm primary" data-act="recall-due">Ôn ngay</button>` : "" },
    { done: learnedToday, off: !next && !learnedToday,
      title: learnedToday ? "Đã học bài mới hôm nay" : next ? `Học Bài ${next.day}: ${next.title}` : "Đã học hết các bài hiện có",
      sub: learnedToday ? "Học thêm bài nữa nếu bạn còn hứng nhé!" : next ? `Tuần ${next.week} · 10 từ · khoảng 15 phút` : "Bài mới sẽ sớm được mở. Hãy tiếp tục ôn mỗi ngày.",
      btn: !learnedToday && next ? `<button class="btn sm ${due ? "" : "primary"}" data-act="go-lesson" data-id="${next.id}">Học bài</button>` : "" }
  ];
  const doneAll = tasks.every(x => x.done || x.off) && tasks.some(x => x.done);
  let rest = "";
  if (alive && !studied && t - st.last === 2) rest = `<b>Hôm qua bạn nghỉ.</b> Học hôm nay để dùng ngày nghỉ phép và giữ chuỗi ${st.n} ngày.`;
  else if (alive && !studied && n) rest = `Học hôm nay để giữ chuỗi ${n} ngày nhé!`;
  else if (restReady(st, t)) rest = "🛡️ Còn 1 ngày nghỉ phép tuần này: lỡ bận 1 ngày, chuỗi vẫn được giữ.";
  else { const d = st.fz + REST_GAP - t; rest = `🛡️ Đã dùng ngày nghỉ phép, có lại sau ${d} ngày.`; }
  return `<section class="today card${doneAll ? " all-done" : ""}" aria-label="Nhiệm vụ hôm nay">
    <div class="td-head"><div><h3>${doneAll ? "Xong nhiệm vụ hôm nay! 🎉" : "Nhiệm vụ hôm nay"}</h3><small>${WEEKDAY_FULL[now.getDay()]}, ${fmtDay(t)}</small></div>
      <div class="td-streak ${studied ? "lit" : ""}" title="Ngày liên tiếp"><span class="flame">🔥</span><b>${n}</b><small>ngày<br>liên tiếp</small></div></div>
    <ol class="td-list">${tasks.map((x, i) => `<li class="${x.done ? "done" : ""}${x.off ? " off" : ""}">
      <span class="td-dot">${x.done ? I.check : i + 1}</span>
      <div class="td-txt"><b>${esc(x.title)}</b><small>${x.sub}</small></div>${x.btn}</li>`).join("")}</ol>
    <div class="td-foot"><p class="td-rest">${doneAll ? "Bạn đã hoàn thành mục tiêu hôm nay. Hẹn gặp lại ngày mai!" : rest}</p>
      <button class="td-remind" data-act="remind-open">🔔 Nhắc học: <b>${remindLabel()}</b></button></div>
  </section>`;
}
function renderWeekbar(){
  if (pickWeek == null) pickWeek = lessonById(P.cur).week;
  const wk = WEEKS.find(w => w.n===pickWeek) || WEEKS[0];
  const ls = LESSONS.filter(l => l.week===wk.n), d = ls.filter(l => P.done[l.id]).length;
  return `<div class="weekbar card">
    <div class="wkbtn">
      <button class="wkarrow" data-act="week-prev" aria-label="Tuần trước" ${wk.n <= 1 ? "disabled" : ""}>‹</button>
      <span class="wkinfo">${I.cal}<span><b>Tuần ${wk.n}</b><small>${esc(wk.title)} · ${d}/${ls.length} bài</small>
        <span class="wkdots" role="group" aria-label="Chọn tuần">${WEEKS.map(w => { const all = LESSONS.filter(l => l.week===w.n), dn = all.filter(l => P.done[l.id]).length;
          return `<button class="${w.n===wk.n ? "on" : ""} ${dn === all.length ? "full" : ""}" data-wkgo="${w.n}" aria-label="Tuần ${w.n}: ${esc(w.title)}" title="Tuần ${w.n}: ${esc(w.title)}"></button>`; }).join("")}</span></span></span>
      <button class="wkarrow" data-act="week-next" aria-label="Tuần sau" ${wk.n >= WEEKS.length ? "disabled" : ""}>›</button>
    </div>
    <div class="days5">${ls.map(l => {
      const n = (P.seen[l.id]||[]).length;
      return `<button class="dayc ${P.done[l.id]?"done":""} ${P.cur===l.id?"current":""}" data-lesson="${l.id}">
        <span class="dt"><b>Bài ${l.day}</b><small>${P.done[l.id] ? "Đã học" : n ? `Đã xem ${n}/10` : "Chưa học"}</small></span>
        <span class="dn"><i class="dot">${P.done[l.id] ? I.check : ""}</i>${esc(l.title)}</span></button>`;
    }).join("")}</div>
  </div>`;
}
function renderLesson(){
  dlgStop();
  panel.className = "panel bare";
  const L = lessonById(P.cur);
  if (!sel || WORDS[sel]?.lesson !== L.id){ sel = L.words[0].w; selFam = null; famOpen = false; }
  markSeen(L, sel);
  const nx = nextLesson(L);
  panel.innerHTML = `
    ${renderToday()}
    ${renderWeekbar()}
    <div class="lgrid">
      <section class="card cloud-card" aria-label="Từ vựng của bài">
        <div class="card-head"><h3>${I.chat}Từ vựng bài học · ${esc(L.title)}</h3><span class="seen-chip" id="seen-chip"></span></div>
        <p class="cloud-sub">Bấm vào một từ để xem nghĩa, phát âm và ví dụ.</p>
        <div class="cloud-area"><div class="cloud" id="cloud"></div></div>
      </section>
      <section class="card wcard" id="detail" aria-label="Chi tiết từ"></section>
      <section class="card qcard" id="quick" aria-label="Bài tập nhanh"></section>
      <section class="card fcard" id="fam-box" aria-label="Gia đình từ và từ liên quan"></section>
    </div>
    ${renderDialog(L)}
    <div class="actbar card">
      <div class="tip">${I.bulb}${P.done[L.id] ? `<span class="done-tag">Đã hoàn thành bài này ngày ${fmtDay(P.done[L.id])}. Bạn có thể kiểm tra lại bất cứ lúc nào.</span>` : `<span>Xem hết 10 từ, nghe phát âm, đọc to câu ví dụ, rồi làm bài kiểm tra nhanh.</span>`}</div>
      <div class="btns">
        ${nx ? `<button class="btn white" data-lesson="${nx.id}">Bài sau ${I.arrow}</button>` : ""}
        <button class="btn primary big" data-act="lesson-check">${I.bolt}${P.done[L.id] ? "Kiểm tra lại" : "Kiểm tra nhanh & hoàn thành"}</button>
      </div>
    </div>`;
  updateSeenChip(L);
  renderDetail();
  renderQuick();
  layoutCloud(L);
}
// Đánh dấu "đã biết": từ được xếp thẳng lên mức nhớ 3 (hỏi lại sau 7 ngày) và được bỏ qua ở bài kiểm tra
function toggleKnown(word, on){
  const w = WORDS[word]; if (!w) return;
  const t = today();
  if (on){
    P.known[word] = t;
    if (!P.srs[word]) P.srs[word] = [3, t + INTERVAL[3], t];
    const L = lessonById(w.lesson), seen = new Set(P.seen[L.id] || []);
    const nxt = L.words.find(x => !seen.has(x.w) && !P.known[x.w] && x.w !== word);
    if (nxt) sel = nxt.w;
  } else {
    delete P.known[word];
    const L = lessonById(w.lesson);
    if (!P.done[L.id]) delete P.srs[word];
  }
  save(); renderStats(); renderLesson();
}
function nextLesson(L){ const i = LESSONS.indexOf(L); return LESSONS[i+1]; }
function markSeen(L, w){
  const s = P.seen[L.id] || [];
  if (!s.includes(w)){ s.push(w); P.seen[L.id] = s; save(); }
}
function updateSeenChip(L){
  const c = $("#seen-chip"); if (c) c.textContent = `Đã xem ${(P.seen[L.id]||[]).length}/${L.words.length}`;
}
const exBold = s => esc(s).replace(/\*(.+?)\*/g, "<b>$1</b>");
function renderDetail(){
  const w = WORDS[sel], box = P.srs[w.w];
  const forms = w.forms ? `<div class="forms-row">
      <span class="fbadge ${w.forms.irr?"":"reg"}">Dạng động từ ${w.forms.irr?"bất quy tắc":"có quy tắc"}:</span>
      <span class="flist">${[[w.w,w.ipa,"V1"],[w.forms.v2,w.forms.ipa2,"V2"],[w.forms.v3,w.forms.ipa3,"V3"]].map(([f,ip,k]) =>
        `<button class="fchip" data-say="${esc(f)}" title="${k} · bấm để nghe"><b>${esc(f)}</b><span class="ipa">${esc(ip)}</span></button>`).join('<span class="sl">/</span>')}</span>
    </div>` : "";
  $("#detail").innerHTML = `${SPARKLES}
    <div class="whead"><span class="wicon">${I.book}</span>
      <div style="min-width:0"><div class="d-word">${esc(w.w)}</div>
        <div class="d-ipa"><span class="ipa">${esc(w.ipa)}</span>${speakBtn(w.w,"sm")}${micBtn(w.w, "wfb")}<span class="pos">${esc(w.pos)}</span></div>
        <div class="d-vi">${esc(w.vi)}</div><span class="sfb" id="wfb" role="status"></span></div></div>
    ${forms}
    <div class="exs">${w.exs.map(e => `
      <div class="exr"><span class="lvt lv${e.lv}" title="${LEVELS[e.lv]}">${["A1","A2","B1"][e.lv]}</span>
        <div><p class="en">${exBold(e.en)}</p><p class="vi">${esc(e.vi)}</p></div>${speakBtn(exPlain(e.en),"sm")}</div>`).join("")}</div>
    <div class="wfoot">
      ${P.known[w.w] ? `<span class="known-tag">${I.check}Bạn đã biết từ này</span><button class="link" data-act="unknow">Bỏ đánh dấu</button>`
        : !box ? `<button class="btn know-btn" data-act="know" title="Bỏ qua từ này trong bài kiểm tra; từ sẽ được hỏi lại sau 7 ngày">${I.check}Tôi biết từ này rồi</button>` : ""}
      ${box ? `<span class="next-rv">${I.clock}Lần ôn tiếp theo: ${box[1]<=today()?"hôm nay":fmtDay(box[1])}</span>` : ""}
    </div>`;
  renderFam(w);
}
function renderFam(w){
  const items = [
    ...w.fam.map(f => ({form:f.form, tag:f.pos, cls:"k-pos", vi:f.vi, ipa:f.ipa, note:false})),
    ...w.rel.map(r => ({form:r.form, tag:r.kind, cls:"k-"+(KIND_CLS[r.kind]||"rel"), vi:r.vi, ipa:r.ipa, note:r.kind==="lưu ý"}))
  ];
  if (selFam && items.findIndex(x => x.form===selFam) >= 4) famOpen = true;
  const shown = famOpen ? items : items.slice(0, 4);
  $("#fam-box").innerHTML = `
    <div class="card-head"><h3>${I.layers}Gia đình từ & từ liên quan</h3>
      ${items.length > 4 ? `<button class="link" data-act="fam-toggle">${famOpen ? "Thu gọn" : `Xem thêm (${items.length-4})`} →</button>` : ""}</div>
    ${items.length ? `<div class="fgrid">${shown.map(it => `
      <div class="fitem ${it.note?"note":""} ${selFam===it.form?"hot":""}">
        <div class="ft"><b>${esc(it.form)}</b><span class="rk ${it.cls}">${esc(it.tag)}</span>${it.ipa ? `<span class="ipa sm">${esc(it.ipa)}</span>` : ""}</div>
        ${it.note ? "" : speakBtn(it.form.replace(/\s*\(.*?\)/g,""),"sm")}<p>${esc(it.vi)}</p></div>`).join("")}</div>`
      : `<p class="muted" style="margin:0">Từ này chưa có từ liên quan.</p>`}`;
}

/* ---------- hội thoại công sở ---------- */
let DLG = {}, dlgPlaying = null;
const DLG_MARK = /\*([^*|]+)(?:\|([^*]+))?\*/g;
const dlgPlain = s => s.replace(DLG_MARK, "$1");
const dlgHtml = s => esc(s).replace(DLG_MARK, (m, f, b) => `<button class="dw" data-dw="${(b || f).toLowerCase()}" title="Xem thẻ từ">${f}</button>`);
const SPK_COLORS = ["#2F6FE0","#E07F0A","#8B5CF6","#0E9F6E","#D04545"];
function renderDialog(L){
  const d = DLG[L.id]; if (!d) return "";
  const showVi = prefGet("vc-dlg-vi", "1") === "1";
  const others = [...new Set(d.lines.map(l => l[0]).filter(w => w !== "Minh"))];
  return `<section class="card dlg-card${showVi ? "" : " no-vi"}" id="dlg" aria-label="Hội thoại công sở">
    <div class="card-head"><h3>${I.chat}Hội thoại công sở</h3>
      <div class="dlg-tools"><button class="btn sm primary" data-act="dlg-play" id="dlg-play">${I.play}Nghe cả đoạn</button>
      <button class="btn sm white" data-act="dlg-vi">${showVi ? "Ẩn" : "Hiện"} bản dịch</button></div></div>
    <p class="dlg-scene">${esc(d.scene)} Bấm vào từ được tô màu để xem lại thẻ từ.</p>
    <div class="dlg">${d.lines.map(([who, en, vi], i) => {
      const me = who === "Minh", col = me ? "#17804F" : SPK_COLORS[others.indexOf(who) % SPK_COLORS.length];
      return `<div class="dl${me ? " mine" : ""}" data-li="${i}">
        <span class="dl-av" style="background:${col}" aria-hidden="true">${esc(who.replace(/^(Mr\.|Ms\.)\s*/, "")[0] || "?")}</span>
        <div class="bubble"><span class="who" style="color:${col}">${esc(who)}</span>
          <p class="en">${dlgHtml(en)}</p><p class="vi">${esc(vi)}</p>
          <div class="dl-acts">${speakBtn(dlgPlain(en), "sm")}${micBtn(dlgPlain(en), "dlfb" + i)}<span class="sfb" id="dlfb${i}" role="status"></span></div>
        </div></div>`; }).join("")}</div>
    ${SR ? `<p class="dlg-tip">🎤 <b>Đóng vai Minh:</b> bấm micro ở các câu bên phải và đọc to. Máy sẽ chấm xem bạn nói đúng bao nhiêu.</p>` : ""}
  </section>`;
}
function dlgStop(){
  if (!dlgPlaying) return;
  dlgPlaying = null;
  try{ speechSynthesis.cancel(); }catch(e){}
  document.querySelectorAll(".dl.playing").forEach(x => x.classList.remove("playing"));
  const b = $("#dlg-play"); if (b) b.innerHTML = `${I.play}Nghe cả đoạn`;
}
function dlgPlayAll(){
  if (dlgPlaying){ dlgStop(); return; }
  const d = DLG[P.cur]; if (!d) return;
  const voices = [...new Set(d.lines.map(l => l[0]))];
  try{ speechSynthesis.cancel(); }catch(e){}
  const run = dlgPlaying = {i: 0};
  $("#dlg-play").innerHTML = "■ Dừng";
  const next = () => {
    if (dlgPlaying !== run) return;
    document.querySelectorAll(".dl.playing").forEach(x => x.classList.remove("playing"));
    if (run.i >= d.lines.length) return dlgStop();
    const el = document.querySelector(`.dl[data-li="${run.i}"]`);
    if (el){ el.classList.add("playing"); el.scrollIntoView({block: "nearest", behavior: "smooth"}); }
    const u = utter(dlgPlain(d.lines[run.i][1]));
    u.pitch = [1, 1.25, .85, 1.12, .95][voices.indexOf(d.lines[run.i][0]) % 5];
    u.onend = u.onerror = () => { if (dlgPlaying === run){ run.i++; setTimeout(next, 380); } };
    speechSynthesis.speak(u);
  };
  next();
}

/* ---------- luyện nói: nhận giọng bằng trình duyệt rồi so với câu mẫu ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const MIC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const micBtn = (t, fb) => SR ? `<button class="mic" data-mic="${esc(t)}" data-fb="${fb}" aria-label="Luyện nói: ${esc(t)}" title="Bấm rồi đọc to (trình duyệt sẽ nhận giọng nói của bạn)">${MIC}</button>` : "";
const SR_ERR = {
  "not-allowed": "Trình duyệt chưa được phép dùng micro. Bấm biểu tượng ổ khóa cạnh địa chỉ web, cho phép Micro rồi thử lại.",
  "service-not-allowed": "Trình duyệt này chưa cho phép nhận giọng nói. Hãy thử Chrome hoặc Edge.",
  "no-speech": "Chưa nghe thấy gì. Bấm micro rồi đọc to, rõ hơn nhé.",
  "audio-capture": "Không tìm thấy micro trên thiết bị.",
  "network": "Nhận giọng nói cần kết nối mạng. Kiểm tra mạng rồi thử lại."
};
const spTok = s => s.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
function lev(a, b){
  const d = Array.from({length: a.length + 1}, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return d[a.length][b.length];
}
function lcsLen(a, b){
  const d = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = a[i-1] === b[j-1] ? d[i-1][j-1] + 1 : Math.max(d[i-1][j], d[i][j-1]);
  return d[a.length][b.length];
}
function speechScore(target, alts){
  const T = spTok(target); let best = {pct: 0, heard: alts[0] || ""};
  for (const alt of alts){
    const H = spTok(alt); if (!H.length) continue;
    const pct = T.length === 1
      ? Math.max(...H.map(h => h === T[0] ? 1 : 1 - lev(h, T[0]) / Math.max(h.length, T[0].length)))
      : lcsLen(T, H) / T.length;
    if (pct > best.pct) best = {pct, heard: alt};
  }
  return best;
}
function setFb(el, cls, html){ if (!el) return; el.className = "sfb" + (cls ? " " + cls : ""); el.innerHTML = html; }
let rec = null;
function listen(btn){
  if (rec){ try{ rec.abort(); }catch(e){} return; }
  const target = btn.dataset.mic, fb = document.getElementById(btn.dataset.fb);
  dlgStop(); try{ speechSynthesis.cancel(); }catch(e){}
  const r = new SR(); r.lang = "en-US"; r.interimResults = false; r.continuous = false; r.maxAlternatives = 5;
  let done = false; rec = r; btn.classList.add("on");
  setFb(fb, "wait", "🎤 Đang nghe… hãy đọc to");
  r.onresult = e => {
    done = true;
    const res = speechScore(target, Array.from(e.results[0], a => a.transcript)), pct = Math.round(res.pct * 100);
    const heard = `<span class="heard">Máy nghe: “${esc(res.heard)}”</span>`;
    if (res.pct >= .85){ setFb(fb, "ok", `Chuẩn rồi! 🎉 ${pct}% ${heard}`); P.spoke = (P.spoke||0) + 1; save(); announceBadges(checkBadges()); }
    else if (res.pct >= .6) setFb(fb, "mid", `Khá tốt: ${pct}%. Nghe mẫu rồi thử lại nhé. ${heard}`);
    else setFb(fb, "bad", `Chưa giống lắm (${pct}%). Bấm loa nghe mẫu, rồi đọc chậm và rõ hơn. ${heard}`);
  };
  r.onerror = e => { done = true; setFb(fb, e.error === "aborted" ? "" : "bad", e.error === "aborted" ? "" : (SR_ERR[e.error] || "Không nhận được giọng nói, thử lại nhé.")); };
  r.onend = () => { btn.classList.remove("on"); if (rec === r) rec = null; if (!done) setFb(fb, "bad", SR_ERR["no-speech"]); };
  try{ r.start(); }catch(e){ rec = null; btn.classList.remove("on"); setFb(fb, "bad", "Không bật được micro. Hãy thử lại."); }
}

/* quick exercise: one gap-fill per lesson word, in order; options are other forms of the same word */
function plural(s){ return /(s|sh|ch|x|z)$/.test(s) ? s+"es" : /[^aeiou]y$/.test(s) ? s.slice(0,-1)+"ies" : s+"s"; }
function quickOpts(w, ans, L){
  const a = ans.toLowerCase(), base = w.w.toLowerCase();
  let c = [base, ...w.fam.filter(f => !/\s/.test(f.form) && FAM_POS.includes(f.pos)).map(f => f.form)];
  if (w.forms && a !== base) c.push(w.forms.v2, w.forms.v3);
  if (/^(v|n)/.test(w.pos)) c.push(plural(base));
  c = [...new Set(c.filter(Boolean).map(x => x.toLowerCase()))].filter(x => x !== a);
  c = shuffle(c).slice(0, 3);
  for (const x of shuffle(L.words)) { if (c.length >= 3) break; const m = marked((x.exs[1]||x.exs[0]).en).toLowerCase(); if (m !== a && !c.includes(m)) c.push(m); }
  return shuffle([a, ...c]);
}
function quickItem(L, i){
  const st = quickState(L), w = L.words[i];
  if (!st.items[i]){ const e = w.exs[1] || w.exs[0], ans = marked(e.en); st.items[i] = {w, e, ans, opts: quickOpts(w, ans, L), picked: null}; }
  return st.items[i];
}
const quickOk = q => q && q.picked != null && q.opts[q.picked] === q.ans.toLowerCase();
function renderQuick(){
  const L = lessonById(P.cur), st = quickState(L), n = L.words.length;
  st.i = Math.min(Math.max(0, st.i), n - 1);
  const Q = quickItem(L, st.i), done = Q.picked != null, ok = quickOk(Q);
  const answered = st.items.filter(x => x && x.picked != null).length, right = st.items.filter(quickOk).length;
  const sent = esc(Q.e.en).replace(/\*(.+?)\*/, done ? `<b class="fill ${ok?"ok":"no"}">${esc(Q.ans)}</b>` : '<span class="blank"></span>');
  const track = Array.from({length: n}, (_, i) => { const q = st.items[i], d = q && q.picked != null;
    return `<button class="qdot ${d ? (quickOk(q) ? "ok" : "no") : ""} ${i === st.i ? "cur" : ""}" data-qgo="${i}" aria-label="Câu ${i+1}${d ? (quickOk(q) ? ": đúng" : ": sai") : ""}" ${i === st.i ? 'aria-current="true"' : ""}>${d ? (quickOk(q) ? "✓" : "✗") : i+1}</button>`; }).join("");
  const allDone = answered === n;
  $("#quick").innerHTML = `
    <div class="card-head"><h3>${I.head}Bài tập nhanh: Điền từ còn thiếu</h3><button class="link" data-act="lesson-check">Làm bài kiểm tra →</button></div>
    <div class="qtrack" role="group" aria-label="Các câu bài tập (bấm để xem lại)">${track}</div>
    <div class="qmain">
      <div class="qq"><span class="qn">${st.i + 1}</span><span>${sent}</span></div>
      <div class="qopts">${Q.opts.map((o,i) => `<button class="qopt ${done && o===Q.ans.toLowerCase() ? "right" : done && i===Q.picked ? "wrong" : ""}" data-q="${i}" ${done?"disabled":""}>${"ABCD"[i]}. ${esc(o)}</button>`).join("")}</div>
      ${done ? `<div class="qfb"><span class="${ok?"ok":"no"}">${ok ? "Chính xác!" : `Bạn chọn “${esc(Q.opts[Q.picked])}”. Đáp án: ${esc(Q.ans)}`}</span><span class="muted">${esc(Q.e.vi)}</span>${speakBtn(exPlain(Q.e.en),"sm")}</div>` : ""}
      ${allDone ? `<div class="qsum">🎉 Xong ${n} câu: đúng <b>${right}/${n}</b>. ${right === n ? "Tuyệt vời!" : "Bấm vào ô đỏ để xem lại câu sai."} <button class="link" data-act="q-reset">Làm lại</button></div>` : ""}
      <div class="qnav">
        <button class="btn sm white" data-act="q-prev" ${st.i === 0 ? "disabled" : ""}>‹ Câu trước</button>
        <span class="muted">${answered ? `Đúng ${right}/${answered} câu đã làm` : `Câu ${st.i + 1}/${n}`}</span>
        <button class="btn sm ${done && !allDone ? "primary" : "white"}" data-act="q-next" ${st.i === n - 1 ? "disabled" : ""}>Câu tiếp ›</button>
      </div>
    </div>`;
}
function answerQuick(i){
  const L = lessonById(P.cur), st = quickState(L), Q = quickItem(L, st.i);
  if (Q.picked != null) return;
  Q.picked = i;
  say(exPlain(Q.e.en));
  renderQuick();
}

function selectWord(w, fam=null){
  sel = w; selFam = fam;
  const L = lessonById(P.cur); markSeen(L, w);
  document.querySelectorAll(".cw").forEach(el => {
    const isHead = el.classList.contains("head");
    el.classList.toggle("sel", isHead && el.dataset.word===w);
    if (isHead && el.dataset.word===w) el.classList.add("seen");
  });
  updateSeenChip(L);
  renderDetail();
  if (window.matchMedia("(max-width:860px)").matches) $("#detail").scrollIntoView({behavior:"smooth", block:"nearest"});
}

/* word pills: archimedean spiral placement with rectangle collision */
let cloudLesson = null;
function layoutCloud(L){
  cloudLesson = L;
  const box = $("#cloud"); if (!box) return;
  const W = box.clientWidth; if (!W) return;
  const s = Math.max(.6, Math.min(1, W/560));
  const sizes = {3:28, 2:23, 1:20};
  const seen = new Set(P.seen[L.id] || []);
  const heads = [...L.words].sort((a,b)=>b.f-a.f).map((w,i) => ({text:w.w, word:w.w, head:true, size:sizes[w.f]*s, cls:"head c"+(i%4===3?2:i%2)}));
  const fams = shuffle(L.words.flatMap(w => w.fam.slice(0,2).map(f => ({text:f.form, word:w.w, fam:f.form, head:false, size:Math.max(12, 14*s), cls:"fam"}))));
  let H = W < 520 ? 380 : 330;
  for (let attempt=0; attempt<4; attempt++){
    box.style.height = H + "px";
    box.innerHTML = "";
    const placed = []; let failed = 0;
    const ratio = W / H;
    const order = [...heads.filter(h => h.word===sel), ...heads.filter(h => h.word!==sel), ...fams];
    for (const it of order){
      const el = document.createElement("button");
      el.className = "cw " + it.cls + (it.head && seen.has(it.word) ? " seen" : "") + (it.head && P.known[it.word] ? " known" : "") + (it.head && it.word===sel ? " sel" : "");
      el.style.fontSize = it.size + "px"; el.textContent = it.text;
      el.dataset.word = it.word; if (it.fam) el.dataset.fam = it.fam;
      el.style.visibility = "hidden"; box.appendChild(el);
      const w = el.offsetWidth, h = el.offsetHeight;
      let ok = false;
      for (let t=0; t<900; t+=0.16){
        const r = 2.4*t;
        const x = W/2 + r*Math.cos(t)*Math.max(1,ratio*.8) - w/2;
        const y = H/2 + r*Math.sin(t) - h/2;
        if (x < 4 || y < 4 || x+w > W-4 || y+h > H-4) continue;
        const pad = it.head ? 10 : 7;
        if (placed.some(p => x < p.x+p.w+pad && x+w+pad > p.x && y < p.y+p.h+pad*.7 && y+h+pad*.7 > p.y)) continue;
        placed.push({x,y,w,h}); el.style.left = x+"px"; el.style.top = y+"px"; el.style.visibility = "visible"; ok = true; break;
      }
      if (!ok){ if (it.head) failed++; el.remove(); }
    }
    if (!failed) break;
    H += 70;
  }
}
let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tab==="lesson" && !view && cloudLesson && $("#cloud")) layoutCloud(cloudLesson); }, 150); });

/* ---------- quiz engine (lesson check + recall) ---------- */
function optionsFor(w, field, n=4){
  const L = lessonById(w.lesson);
  let pool = L.words.filter(x => x.w!==w.w);
  if (pool.length < n-1) pool = pool.concat(Object.values(WORDS).filter(x => x.w!==w.w && !pool.includes(x)));
  const others = shuffle(pool).filter((x,i,a) => a.findIndex(y=>y[field]===x[field])===i && x[field]!==w[field]).slice(0,n-1);
  return shuffle([w, ...others]);
}
const FAM_POS = ["n.","v.","adj.","adv.","số nhiều"];
const famCandidates = w => w.fam.filter(f => FAM_POS.includes(f.pos) && !/\s/.test(f.form));
// Bài kiểm tra cuối bài: trộn chọn nghĩa, nghe chọn từ và điền từ vào câu dễ (A1/A2)
const LESSON_MIX = ["mc","listen","gap","mc","listen","gap","mc","gap","listen","mc"];
function exerciseFor(w, mode, i=0){
  if (mode==="lesson"){
    const kind = LESSON_MIX[i % LESSON_MIX.length];
    return kind==="gap" ? {kind, w, ex: w.exs[pick([0,1])] || w.exs[0]} : {kind, w};
  }
  const box = (P.srs[w.w]||[1])[0];
  let kinds = box<=1 ? ["mc","listen"] : box===2 ? ["mc","listen","type","gap","forms"] : ["type","gap","family","forms"];
  if (!famCandidates(w).length) kinds = kinds.filter(k => k!=="family");
  if (!(w.forms && w.forms.irr)) kinds = kinds.filter(k => k!=="forms");
  const kind = pick(kinds);
  const ex = {kind, w};
  if (kind==="family") ex.fam = pick(famCandidates(w));
  if (kind==="gap") ex.ex = w.exs[box<=2 ? pick([0,1]) : pick([1,2])] || w.exs[0];
  if (kind==="forms") ex.which = w.forms.v2===w.forms.v3 ? "both" : pick(["v2","v3"]);
  return ex;
}
function startQuiz(words, mode, title){
  const items = shuffle(words).map((w, i) => exerciseFor(WORDS[w] || w, mode, i));
  view = {type:"quiz", mode, title, items:shuffle(items), i:0, right:0, wrong:[], answered:false, hints:0, retry:new Set()};
  renderQuiz();
}
function renderQuiz(){
  panel.className = "panel";
  const v = view;
  if (v.i >= v.items.length) return renderSummary();
  const it = v.items[v.i], w = it.w;
  v.answered = false; v.hints = 0;
  const total = v.items.length;
  const head = `<div class="ex-head"><span>${esc(v.title)}</span><div class="meter"><i style="width:${v.i/total*100}%"></i></div><span>${v.i+1}/${total}</span></div>`;
  let body = "";
  if (it.kind==="mc"){
    it.opts = it.opts || optionsFor(w, "vi");
    body = `<div class="prompt"><span class="kind">Chọn nghĩa đúng</span><div class="big">${esc(w.w)}</div><div><span class="ipa">${esc(w.ipa)}</span> <span class="pos">${esc(w.pos)}</span></div>${speakBtn(w.w)}</div>
      <div class="options">${it.opts.map((o,i) => `<button class="opt" data-opt="${i}"><kbd>${i+1}</kbd><span>${esc(o.vi)}</span></button>`).join("")}</div>`;
  } else if (it.kind==="listen"){
    it.opts = it.opts || optionsFor(w, "w");
    body = `<div class="prompt"><span class="kind">Nghe và chọn từ bạn nghe được</span>${speakBtn(w.w,"big")}<span class="muted">Bấm loa để nghe lại</span></div>
      <div class="options">${it.opts.map((o,i) => `<button class="opt" data-opt="${i}"><kbd>${i+1}</kbd><span>${esc(o.w)}</span></button>`).join("")}</div>`;
  } else if (it.kind==="type"){
    body = `<div class="prompt"><span class="kind">Gõ từ tiếng Anh</span><div class="mid">${esc(w.vi)}</div><span class="pos">${esc(w.pos)}</span><div class="mask" id="mask"></div></div>`+inputBlock();
  } else if (it.kind==="gap"){
    const sent = esc(it.ex.en).replace(/\*(.+?)\*/, '<span class="gap"></span>');
    body = `<div class="prompt"><span class="kind">Điền từ còn thiếu · ${LEVELS[it.ex.lv]}</span><div class="sent">${sent}</div><div class="muted">${esc(it.ex.vi)}</div><div class="mask" id="mask"></div></div>`+inputBlock();
  } else if (it.kind==="forms"){
    const lab = it.which==="v2" ? "V2 · quá khứ đơn" : it.which==="v3" ? "V3 · quá khứ phân từ" : "V2 = V3 (giống nhau)";
    body = `<div class="prompt"><span class="kind">Động từ bất quy tắc</span><div class="mid">${esc(w.w)} → ?</div><span class="pos">${lab}</span><div class="muted">${esc(w.vi)}</div><div class="mask" id="mask"></div></div>`+inputBlock();
  } else if (it.kind==="family"){
    body = `<div class="prompt"><span class="kind">Gia đình từ</span><div class="mid">${esc(w.w)} <span class="pos">${esc(w.pos)}</span> → ? <span class="pos">${esc(it.fam.pos)}</span></div><div class="muted">Nghĩa cần tìm: “${esc(it.fam.vi)}”</div><div class="mask" id="mask"></div></div>`+inputBlock();
  }
  panel.innerHTML = `<div class="ex-wrap">${head}${body}<div class="feedback" id="fb"></div><div class="actions" id="acts">${
    ["type","gap","family","forms"].includes(it.kind) ? `<button class="btn ghost" data-act="hint">Gợi ý 1 chữ</button><button class="btn primary" data-act="check">Kiểm tra</button>` : ""}
    <button class="btn ghost" data-act="quit">Dừng</button></div></div>`;
  updateMask();
  if (it.kind==="listen") setTimeout(() => say(w.w), 250);
  const inp = $("#ans"); if (inp) inp.focus();
}
const inputBlock = () => `<input class="answer" id="ans" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Gõ câu trả lời…" aria-label="Câu trả lời">`;
function expected(it){
  if (it.kind==="gap") return marked(it.ex.en);
  if (it.kind==="family") return it.fam.form;
  if (it.kind==="forms") return it.which==="v3" ? it.w.forms.v3 : it.w.forms.v2;
  return it.w.w;
}
function updateMask(){
  const m = $("#mask"); if (!m) return;
  const it = view.items[view.i], ans = expected(it);
  m.textContent = ans.split("").map((c,i) => c===" " ? "  " : (i<Math.max(1,view.hints) ? c : "_")).join("");
}
function finishAnswer(ok){
  const v = view, it = v.items[v.i], w = it.w;
  v.answered = true;
  const first = !v.retry.has(v.i);
  if (ok) v.right += first ? 1 : 0;
  if (v.mode==="recall" && first){ grade(w.w, ok && v.hints===0); P.rv = (P.rv||0) + 1; touchStreak(); save(); renderStats(); }
  if (!ok && first){ v.wrong.push(w.w); v.items.push({...it, opts:null}); v.retry.add(v.items.length-1); }
  const fb = $("#fb");
  fb.className = "feedback " + (ok ? "ok" : "no");
  fb.innerHTML = (ok ? "Chính xác!" : `Đáp án: ${esc(expected(it))}`) +
    `<small><b>${esc(w.w)}</b> ${esc(w.ipa)} · ${esc(w.vi)}${!ok && first ? " · từ này sẽ được hỏi lại cuối lượt" : ""}</small>`;
  $("#acts").innerHTML = `<button class="btn primary" data-act="next">${v.i+1>=v.items.length ? "Xem kết quả" : "Tiếp theo →"}</button>`;
  $("#acts button").focus();
  say(expected(it));
}
function answerOpt(i){
  const v = view; if (v.answered) return;
  const it = v.items[v.i]; if (!it.opts || !it.opts[i]) return;
  const ok = it.opts[i].w === it.w.w;
  document.querySelectorAll(".opt").forEach((b,j) => { b.disabled = true; if (it.opts[j].w===it.w.w) b.classList.add("right"); else if (j===i) b.classList.add("wrong"); });
  finishAnswer(ok);
}
function answerText(){
  const v = view; if (v.answered) return;
  const inp = $("#ans"); const val = norm(inp.value); if (!val) return;
  const it = v.items[v.i];
  const ok = val === norm(expected(it)) || (it.kind==="gap" && val===norm(it.w.w) && norm(it.w.w)===norm(expected(it)));
  inp.classList.add(ok ? "ok" : "no"); inp.readOnly = true;
  finishAnswer(ok);
}
/* ---------- nhắc học hằng ngày: email (máy chủ gửi) hoặc sự kiện lặp lại trong lịch ---------- */
let REMIND = null, REMIND_ERR = null;   // REMIND = dòng trong bảng reminders của người học
const pad2 = n => String(n).padStart(2, "0");
const calHour = () => { const v = prefGet("vc-cal-hour", ""); return v === "" ? null : +v; };
function remindLabel(){
  const parts = [];
  if (REMIND && REMIND.email_on) parts.push(`email ${pad2(REMIND.hour)}:00`);
  if (calHour() != null) parts.push(`lịch ${pad2(calHour())}:00`);
  return parts.length ? parts.join(" · ") : "đang tắt";
}
async function loadReminder(){
  if (!SB || !MY_ID) return;
  try{
    const { data, error } = await SB.from("reminders").select("email_on, hour, tz").eq("user_id", MY_ID).maybeSingle();
    if (error) REMIND_ERR = error; else REMIND = data || null;
  }catch(e){ REMIND_ERR = e; }
  if (tab === "lesson" && !view) renderLesson();
}
const SITE = () => new URL("index.html", location.href).href;
function nextAt(hour){
  const now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}
const icsStamp = d => `${d.getFullYear()}${pad2(d.getMonth()+1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
const CAL_TITLE = "Học tiếng Anh · Vocabulary Challenge";
const calDesc = () => `Ôn các từ đến hạn và học 10 từ mới, khoảng 20 phút: ${SITE()}`;
function gcalUrl(hour){
  const d = nextAt(hour), e = new Date(d.getTime() + 15 * 60000);
  const q = new URLSearchParams({action: "TEMPLATE", text: CAL_TITLE, details: calDesc(), dates: icsStamp(d) + "/" + icsStamp(e),
    ctz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Ho_Chi_Minh", recur: "RRULE:FREQ=DAILY"});
  return "https://calendar.google.com/calendar/render?" + q.toString();
}
function downloadIcs(hour){
  const icsText = s => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
  const now = new Date(), stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  // giờ "trôi nổi" (không gắn múi giờ): lịch sẽ nhắc đúng giờ địa phương của thiết bị
  const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Vocabulary Challenge//VI","CALSCALE:GREGORIAN","METHOD:PUBLISH",
    "BEGIN:VEVENT", `UID:vc-daily-${MY_ID || "guest"}@vocabulary-challenge`, `DTSTAMP:${stamp}`, `DTSTART:${icsStamp(nextAt(hour))}`,
    "DURATION:PT15M", "RRULE:FREQ=DAILY", `SUMMARY:${icsText(CAL_TITLE)}`, `DESCRIPTION:${icsText(calDesc())}`, `URL:${SITE()}`,
    "BEGIN:VALARM","ACTION:DISPLAY",`DESCRIPTION:${icsText("Đến giờ học tiếng Anh rồi!")}`,"TRIGGER:PT0M","END:VALARM",
    "END:VEVENT","END:VCALENDAR"].join("\r\n");
  const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(new Blob([ics], {type: "text/calendar"})), download: "nhac-hoc-vocabulary-challenge.ics"});
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function openRemind(){
  toggleMenu(false);
  let el = $("#rm-dlg");
  if (!el){ el = document.createElement("div"); el.id = "rm-dlg"; el.className = "tour"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "rm-t"); document.body.appendChild(el); }
  const hour = (REMIND && REMIND.hour != null) ? REMIND.hour : (calHour() != null ? calHour() : 20);
  const hours = Array.from({length: 18}, (_, i) => i + 6);
  el.innerHTML = `<div class="tour-card rm-card">
    <span class="tour-ic">🔔</span>
    <h3 id="rm-t">Nhắc học hằng ngày</h3>
    <p class="rm-sub">Chọn giờ bạn thường rảnh. Học đều mỗi ngày một chút là cách nhanh nhất để nhớ lâu.</p>
    <label class="rm-hour">Giờ nhắc <select id="rm-hour">${hours.map(h => `<option value="${h}" ${h === hour ? "selected" : ""}>${pad2(h)}:00</option>`).join("")}</select></label>
    <div class="rm-opt">
      <h4>📧 Email nhắc học</h4>
      <p>Gửi tới <b>${esc((ME && ME.email) || "")}</b> lúc giờ đã chọn, <b>chỉ những ngày bạn chưa học</b>. Thư cho biết số từ cần ôn và chuỗi ngày của bạn.</p>
      <label class="rm-switch"><input type="checkbox" id="rm-email" ${REMIND && REMIND.email_on ? "checked" : ""}><span>Bật email nhắc học</span></label>
    </div>
    <div class="rm-opt">
      <h4>📅 Nhắc bằng lịch trên điện thoại / máy tính</h4>
      <p>Thêm một sự kiện lặp lại mỗi ngày vào lịch của bạn. Lịch sẽ tự hiện thông báo, kể cả khi bạn không mở email.</p>
      <div class="rm-cal"><a class="btn white" id="rm-gcal" href="${esc(gcalUrl(hour))}" target="_blank" rel="noopener">Thêm vào Google Calendar</a>
        <button class="btn white" data-act="rm-ics">Tải tệp lịch (iPhone, Outlook)</button></div>
      <small class="muted">Muốn đổi giờ hoặc tắt nhắc bằng lịch: sửa hoặc xóa sự kiện ngay trong ứng dụng lịch.</small>
    </div>
    <p class="rm-msg" id="rm-msg" role="status"></p>
    <div class="tour-btns"><button class="btn ghost" data-act="rm-close">Đóng</button><button class="btn primary" data-act="rm-save">Lưu cài đặt</button></div>
  </div>`;
  el.hidden = false;
  $("#rm-hour").addEventListener("change", () => { $("#rm-gcal").href = gcalUrl(+$("#rm-hour").value); });
  $("#rm-gcal").addEventListener("click", () => { prefSet("vc-cal-hour", $("#rm-hour").value); });
  $("#rm-hour").focus();
}
function closeRemind(){ const el = $("#rm-dlg"); if (el) el.hidden = true; if (tab === "lesson" && !view) renderLesson(); }
async function saveRemind(){
  const msg = $("#rm-msg"), on = $("#rm-email").checked, hour = +$("#rm-hour").value;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Ho_Chi_Minh";
  msg.className = "rm-msg"; msg.textContent = "Đang lưu…";
  const row = {email_on: on, hour, tz};
  const { error } = REMIND ? await SB.from("reminders").update(row).eq("user_id", MY_ID)
                           : await SB.from("reminders").insert(Object.assign({user_id: MY_ID}, row));
  if (error){
    msg.className = "rm-msg err";
    msg.textContent = /reminders|PGRST205|42P01|schema cache/i.test((error.code||"") + (error.message||""))
      ? "Máy chủ chưa bật chức năng nhắc học. Chủ trang cần chạy lại tệp supabase/schema.sql." : "Chưa lưu được, vui lòng thử lại.";
    return;
  }
  REMIND = Object.assign({}, REMIND || {}, row);
  msg.className = "rm-msg ok";
  msg.textContent = on ? `Đã bật. Bạn sẽ nhận email lúc ${pad2(hour)}:00 vào những ngày chưa học.` : "Đã lưu. Email nhắc học đang tắt.";
}

/* ---------- huy hiệu cột mốc ---------- */
const BADGES = [
  {id:"first",   ic:"🌱", name:"Khởi động",         desc:"Hoàn thành bài học đầu tiên", k:"lessons", goal:1},
  {id:"l5",      ic:"📘", name:"Tuần đầu tiên",     desc:"Hoàn thành 5 bài học",       k:"lessons", goal:5},
  {id:"l20",     ic:"📚", name:"Mọt sách",          desc:"Hoàn thành 20 bài học",      k:"lessons", goal:20},
  {id:"w50",     ic:"🥉", name:"50 từ",             desc:"Học được 50 từ",             k:"learned", goal:50},
  {id:"w100",    ic:"🥈", name:"100 từ",            desc:"Học được 100 từ",            k:"learned", goal:100},
  {id:"w200",    ic:"🥇", name:"200 từ",            desc:"Học được 200 từ",            k:"learned", goal:200},
  {id:"w400",    ic:"🏆", name:"400 từ",            desc:"Học được 400 từ",            k:"learned", goal:400},
  {id:"w1000",   ic:"💎", name:"1000 từ",           desc:"Học được 1000 từ",           k:"learned", goal:1000},
  {id:"w2000",   ic:"👑", name:"Bậc thầy 2000 từ",  desc:"Học trọn 2000 từ cốt lõi",   k:"learned", goal:2000},
  {id:"s3",      ic:"🔥", name:"Chuỗi 3 ngày",      desc:"Học 3 ngày liên tiếp",       k:"best",    goal:3},
  {id:"s7",      ic:"⚡", name:"Chuỗi 7 ngày",      desc:"Học 7 ngày liên tiếp",       k:"best",    goal:7},
  {id:"s30",     ic:"🌟", name:"Chuỗi 30 ngày",     desc:"Học 30 ngày liên tiếp",      k:"best",    goal:30},
  {id:"s100",    ic:"🚀", name:"Chuỗi 100 ngày",    desc:"Học 100 ngày liên tiếp",     k:"best",    goal:100},
  {id:"perfect", ic:"🎯", name:"Điểm tuyệt đối",    desc:"Đúng hết ngay lần đầu trong một bài kiểm tra", k:"perfect", goal:1},
  {id:"rv100",   ic:"🔁", name:"Chăm ôn bài",       desc:"Ôn 100 lượt ở Recall",       k:"rv",      goal:100},
  {id:"rv500",   ic:"♻️", name:"Ôn không nghỉ",     desc:"Ôn 500 lượt ở Recall",       k:"rv",      goal:500},
  {id:"strong50",ic:"🧠", name:"Trí nhớ vững",      desc:"50 từ đạt mức nhớ vững",     k:"strong",  goal:50},
  {id:"speak10", ic:"🎤", name:"Dám nói",           desc:"Đọc chuẩn 10 lần ở phần luyện nói", k:"spoke", goal:10},
  {id:"top3",    ic:"🏅", name:"Top 3 tuần",        desc:"Lọt top 3 bảng xếp hạng tuần", k:"top3",  goal:1}
];
function badgeStats(){
  const learned = learnedWords();
  return {lessons: Object.keys(P.done).filter(id => LESSONS.some(l => l.id===id)).length, learned: learned.length,
    strong: learned.filter(w => P.srs[w][0] >= STRONG).length, best: Math.max(P.best||0, streakNow()),
    perfect: P.perfect||0, rv: P.rv||0, spoke: P.spoke||0, top3: P.top3||0};
}
// Trao huy hiệu mới đạt được; trả về danh sách vừa nhận
function checkBadges(){
  const st = badgeStats(), t = today(), got = [];
  for (const b of BADGES) if (!P.badges[b.id] && st[b.k] >= b.goal){ P.badges[b.id] = t; got.push(b); }
  if (got.length) save();
  return got;
}
let toastTimer = null;
function toast(html){
  let el = $("#vc-toast");
  if (!el){ el = document.createElement("div"); el.id = "vc-toast"; el.className = "vc-toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.innerHTML = html; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 4200);
}
function announceBadges(list){
  if (!list.length) return;
  toast(`<span class="tb-ic">${list.map(b => b.ic).join(" ")}</span><span><b>Huy hiệu mới!</b> ${list.map(b => esc(b.name)).join(", ")}</span>`);
}
function renderBadges(){
  const st = badgeStats(), n = BADGES.filter(b => P.badges[b.id]).length;
  return `<section class="card badges-card" id="badges"><div class="card-head"><h3>🏅 Huy hiệu</h3><span class="seen-chip">${n}/${BADGES.length}</span></div>
    <div class="bgrid">${BADGES.map(b => { const got = P.badges[b.id], cur = Math.min(st[b.k], b.goal);
      return `<div class="bdg${got ? " got" : ""}" title="${esc(b.desc)}"><span class="bic">${b.ic}</span><b>${esc(b.name)}</b><small>${got ? "Đạt ngày " + fmtDay(got) : esc(b.desc)}</small>
        ${got ? "" : `<span class="bbar"><i style="width:${cur / b.goal * 100}%"></i></span><small class="bnum">${cur}/${b.goal}</small>`}</div>`; }).join("")}</div></section>`;
}

function myRank(){
  if (!BOARD || !MY_ID) return null;
  const n = learnedWords().length, others = BOARD.filter(r => r.id !== MY_ID);
  return {pos: others.filter(r => (r.learned||0) > n).length + 1, total: others.length + 1};
}
function completeLesson(L){
  const t = today();
  const before = {learned: learnedWords().length, streak: streakNow(), rank: myRank(), wasDone: !!P.done[L.id]};
  STREAK_SAVED = false;
  L.words.forEach(w => { if (!P.srs[w.w]) P.srs[w.w] = [1, t+1, t]; });
  if (!P.done[L.id]) P.done[L.id] = t;
  touchStreak(); save(); renderStats();
  return before;
}
function streakPill(){
  const saved = STREAK_SAVED; STREAK_SAVED = false;
  return `<div class="streak-pill">🔥 ${streakNow()} ngày liên tiếp${saved ? " · 🛡️ ngày nghỉ phép đã giữ chuỗi cho bạn" : ""}</div>`;
}
const confetti = () => `<div class="confetti" aria-hidden="true">${Array.from({length:28}, (_, i) =>
  `<i style="left:${(i*37)%100}%;animation-delay:${(i%7)*0.12}s;animation-duration:${1.6 + (i%5)*0.25}s"></i>`).join("")}</div>`;
function renderLessonDone(L, before, opts){
  const right = opts.right, n = opts.n, known = opts.known || 0, wrong = opts.wrong || [];
  const after = {learned: learnedWords().length, streak: streakNow(), rank: myRank()};
  const pct = n ? right / n : 1;
  const head = before.wasDone ? "Đã ôn lại bài này"
    : !n ? "Bạn đã biết hết các từ của bài này!"
    : pct === 1 ? "Xuất sắc! Đúng hết ngay lần đầu."
    : pct >= .7 ? "Làm tốt lắm! Bạn đã nắm được phần lớn bài."
    : "Hoàn thành rồi! Các từ sai sẽ được ôn lại từ ngày mai.";
  const dWords = after.learned - before.learned, dStreak = after.streak - before.streak;
  const rankUp = before.rank && after.rank && after.rank.pos < before.rank.pos;
  const notes = [];
  for (const b of checkBadges()) notes.push(`${b.ic} Huy hiệu mới: <b>${esc(b.name)}</b> · ${esc(b.desc)}`);
  if (STREAK_SAVED) notes.push("🛡️ Hôm qua bạn nghỉ, <b>ngày nghỉ phép</b> đã giữ chuỗi cho bạn. Ngày nghỉ phép có lại sau 7 ngày.");
  if (known) notes.push(`✓ ${known} từ bạn đã biết được bỏ qua, sẽ được hỏi lại sau 7 ngày để chắc bạn còn nhớ.`);
  const nx = nextLesson(L);
  panel.className = "panel";
  panel.innerHTML = `<div class="done-wrap">
    ${before.wasDone ? "" : confetti()}
    <img class="done-owl" src="img/owl.webp" width="216" height="174" alt="">
    <div class="label">${before.wasDone ? "Kiểm tra lại" : "Hoàn thành"} · Tuần ${L.week}</div>
    <h2 class="done-title">Bài ${L.day}: ${esc(L.title)}</h2>
    <p class="done-head">${head}</p>
    <div class="done-stats">
      ${n ? `<div class="ds"><b>${right}/${n}</b><span>Đúng ngay lần đầu</span></div>` : ""}
      <div class="ds fire"><b>🔥 ${after.streak}</b><span>${dStreak > 0 ? `Chuỗi ngày <em>+${dStreak}</em>` : "Ngày liên tiếp"}</span></div>
      <div class="ds"><b>${after.learned}</b><span>Từ đã học${dWords > 0 ? ` <em>+${dWords}</em>` : ""}</span></div>
      ${after.rank ? `<div class="ds"><b>#${after.rank.pos}</b><span>${rankUp ? `Tăng <em>${before.rank.pos - after.rank.pos} hạng</em>` : `Trên ${after.rank.total} người học`}</span></div>` : ""}
    </div>
    ${notes.length ? `<ul class="done-notes">${notes.map(x => `<li>${x}</li>`).join("")}</ul>` : ""}
    ${wrong.length ? `<div class="label">Từ cần chú ý</div><div class="chips">${[...new Set(wrong)].map(w => `<span class="chip">${esc(w)} · ${esc(WORDS[w].vi)}</span>`).join("")}</div>` : ""}
    <p class="muted done-next">${before.wasDone ? "Lịch ôn của các từ vẫn giữ nguyên."
      : n ? `${n} từ mới đã vào lịch ôn. Lần Recall đầu tiên: <b>ngày mai (${fmtDay(today()+1)})</b>.`
      : `Các từ đã biết sẽ được hỏi lại vào <b>${fmtDay(today()+INTERVAL[3])}</b>.`}</p>
    <div class="actions">${nx ? `<button class="btn primary" data-act="goto-next">Sang bài tiếp: ${esc(nx.title)}</button>` : ""}<button class="btn" data-act="home">Về trang học</button></div>
  </div>`;
  view = {type:"done", mode:"lesson"};
  if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({block:"start", behavior:"smooth"});
  const b = panel.querySelector(".btn.primary"); if (b) b.focus({preventScroll:true});
}
function renderSummary(){
  const v = view, n = new Set(v.items.map(x=>x.w.w)).size;
  if (v.mode==="lesson"){
    const L = lessonById(P.cur);
    if (n >= 5 && v.right === n) P.perfect = (P.perfect||0) + 1;
    const before = completeLesson(L);
    return renderLessonDone(L, before, {right: v.right, n, wrong: v.wrong, known: v.known});
  }
  const nextDue = Math.min(...learnedWords().map(w => P.srs[w][1]));
  const pct = n ? v.right/n : 0;
  setTimeout(() => announceBadges(checkBadges()), 400);
  panel.innerHTML = `<div class="summary">
    <div class="label">${esc(v.title)}</div>
    <div class="score">${v.right}/${n}</div>
    <p style="margin:0">${pct===1 ? "Tuyệt vời! Bạn nhớ hết." : pct>=.7 ? "Tốt lắm! Vài từ cần ôn thêm." : "Không sao. Ôn đi ôn lại chính là cách để nhớ lâu."}</p>
    ${streakPill()}
    ${v.wrong.length ? `<div class="label">Từ cần chú ý</div><div class="chips">${[...new Set(v.wrong)].map(w => `<span class="chip">${esc(w)} · ${esc(WORDS[w].vi)}</span>`).join("")}</div>` : ""}
    <p>${dueWords().length ? `Còn ${dueWords().length} từ đến hạn ôn hôm nay.` : `Bạn đã ôn xong hôm nay. Lượt ôn tiếp theo: <b>${nextDue<=today()+1?"ngày mai":fmtDay(nextDue)}</b>.`}</p>
    <div class="actions"><button class="btn primary" data-act="home">Xong</button></div></div>`;
  view = {type:"done", mode:"recall"};
}
// Bắt đầu kiểm tra cuối bài: bỏ qua các từ người học đã đánh dấu là đã biết
function startLessonCheck(){
  const L = lessonById(P.cur), known = L.words.filter(w => P.known[w.w]).length;
  const words = L.words.filter(w => !P.known[w.w]).map(w => w.w);
  if (!words.length){ const before = completeLesson(L); return renderLessonDone(L, before, {right:0, n:0, known}); }
  startQuiz(words, "lesson", "Kiểm tra nhanh · " + L.title);
  view.known = known;
}

/* ---------- recall tab ---------- */
function renderRecallHome(){
  panel.className = "panel";
  const learned = learnedWords();
  if (!learned.length){
    panel.innerHTML = `<div class="empty"><h2>Chưa có từ nào để ôn</h2><p>Hoàn thành bài học đầu tiên (xem 10 từ và làm bài kiểm tra nhanh). Các từ sẽ tự vào lịch ôn từ ngày hôm sau.</p><button class="btn primary" data-tab="lesson">Đi đến Bài học</button></div>`;
    return;
  }
  const t = today(), due = dueWords();
  const week = learned.filter(w => P.srs[w][2] >= t-6);
  const byWeek = WEEKS.map(wk => ({n:wk.n, words: learned.filter(w => lessonById(WORDS[w].lesson).week===wk.n)}));
  panel.innerHTML = `
    <div><h2 style="font-size:26px">Recall</h2><p class="muted" style="margin:4px 0 0">Mỗi từ được hỏi lại sau 1, 3, 7, 14, 30 rồi 60 ngày. Trả lời sai thì từ đó quay lại ôn từ ngày mai.</p></div>
    <div class="modes">
      <div class="mode main"><span class="label">Mỗi ngày · ~5 phút</span><h3>Ôn đến hạn hôm nay</h3><div class="n">${due.length}</div>
        <p>${due.length ? "Những từ bạn sắp quên. Ôn ngay để giữ chúng lâu hơn." : "Không còn từ nào đến hạn. Quay lại vào ngày mai nhé."}</p>
        <button class="btn primary push" data-act="recall-due" ${due.length?"":"disabled"}>Bắt đầu ôn</button></div>
      <div class="mode"><span class="label">Thứ 7 · ~10 phút</span><h3>Recall 7 ngày qua</h3><div class="n">${week.length}</div>
        <p>Tất cả từ bạn học trong 7 ngày, kể cả từ vừa học hôm nay. Dùng được ngay sau khi xong bài.</p>
        <button class="btn push" data-act="recall-week" ${week.length?"":"disabled"}>Ôn cả tuần</button></div>
      <div class="mode"><span class="label">Khi muốn ôn sâu</span><h3>Ôn theo tuần học</h3>
        <p>Chọn một tuần trong lộ trình để ôn lại các từ đã học.</p>
        <div class="wk-btns push">${byWeek.map(b => `<button class="btn" data-act="recall-wk" data-wk="${b.n}" ${b.words.length?"":"disabled"}>Tuần ${b.n} · ${b.words.length}</button>`).join("")}</div></div>
    </div>`;
}
function startRecall(words, title){
  const list = shuffle(words).sort((a,b) => P.srs[a][0]-P.srs[b][0]).slice(0, 20);
  view = {type:"cards", title, items:list.map(w => ({w, again:0, graded:false})), i:0, flipped:false, tally:{hard:0, ok:0, easy:0}};
  renderCards();
}
const POS_VI = {"n.":"Danh từ","v.":"Động từ","adj.":"Tính từ","adv.":"Trạng từ","conj.":"Liên từ","prep.":"Giới từ"};
const posVi = p => p.split("/").map(x => POS_VI[x.trim()] || x.trim()).join(" / ");
const LV_SHORT = ["A1","A2","B1"];
function renderCards(){
  panel.className = "panel";
  const v = view;
  if (v.i >= v.items.length) return renderCardsSummary();
  const it = v.items[v.i], w = WORDS[it.w];
  const firstRound = v.items.filter(x => !x.again).length;
  const pos = Math.min(v.i + 1, v.items.length);
  const exList = (withVi) => `<div class="fc-exs">${w.exs.map(e => `
      <div class="fc-ex"><span class="lvt lv${e.lv}" title="${LEVELS[e.lv]}">${LV_SHORT[e.lv]}</span>
        <div><p class="en">${exBold(e.en)}</p>${withVi ? `<p class="vi">${esc(e.vi)}</p>` : ""}</div>${speakBtn(exPlain(e.en),"sm")}</div>`).join("")}</div>`;
  const forms = w.forms ? `<div class="fc-forms">V1 – V2 – V3: <b>${esc(w.w)}</b> · <b>${esc(w.forms.v2)}</b> <span class="ipa">${esc(w.forms.ipa2)}</span> · <b>${esc(w.forms.v3)}</b> <span class="ipa">${esc(w.forms.ipa3)}</span></div>` : "";
  const [box] = P.srs[it.w] || [1];
  const easyDays = INTERVAL[Math.min(MAX_BOX, box+1)];
  panel.innerHTML = `<div class="fc-wrap">
    <div class="fc-top"><span class="fc-tag">Spaced repetition • Ôn tập chủ động</span><span class="fc-count">Thẻ ${pos} / ${v.items.length}</span></div>
    <div class="fc-bar"><i style="width:${v.i/v.items.length*100}%"></i></div>
    <div class="flip ${v.flipped?"on":""}" data-act="flip" tabindex="0" role="button" aria-label="Lật thẻ" aria-pressed="${v.flipped}">
      <div class="flip-in">
        <div class="face front">
          <span class="fc-pos">${esc(posVi(w.pos))}</span>
          <div class="fc-word">${esc(w.w)}</div>
          <div class="fc-ipa"><span class="ipa">${esc(w.ipa)}</span>${speakBtn(w.w,"solid")}</div>
          ${exList(false)}
          <div class="fc-hint">${ic('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>')}Bấm vào thẻ để lật xem nghĩa tiếng Việt</div>
        </div>
        <div class="face back">
          <span class="fc-pos">${esc(posVi(w.pos))}</span>
          <div class="fc-word sm">${esc(w.w)} <span class="ipa" style="font-size:.5em">${esc(w.ipa)}</span></div>
          <div class="fc-vi">${esc(w.vi)}</div>
          ${forms}
          ${exList(true)}
          <div class="fc-hint">${ic('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>')}Bấm để lật lại mặt trước</div>
        </div>
      </div>
    </div>
    <div class="rate">
      <button class="rbtn hard" data-r="hard">😓 Khó (Ôn lại ngay)<small>Hỏi lại cuối lượt · ôn lại ngày mai</small><kbd>Phím 1</kbd></button>
      <button class="rbtn ok" data-r="ok">🤔 Tạm ổn (1 ngày)<small>Giữ mức nhớ · ôn lại sau 1 ngày</small><kbd>Phím 2</kbd></button>
      <button class="rbtn easy" data-r="easy">🤩 Dễ (Đã thuộc)<small>Ôn lại sau ${easyDays} ngày</small><kbd>Phím 3</kbd></button>
    </div>
    <div class="fc-foot"><span>${esc(v.title)} · ${firstRound} từ${v.items.length > firstRound ? ` · ${v.items.length - firstRound} lượt ôn lại` : ""}</span><span>Phím tắt: <b>Space</b> lật thẻ · <b>1 2 3</b> đánh giá</span><button class="btn ghost" data-act="quit">Dừng</button></div>
  </div>`;
}
function rateCard(r){
  const v = view; if (!v || v.type!=="cards") return;
  const it = v.items[v.i]; if (!it) return;
  if (!it.graded){
    const t = today(); let [box, , learned] = P.srs[it.w] || [1,t,t];
    if (r==="hard") box = 1;
    else if (r==="easy") box = Math.min(MAX_BOX, box+1);
    else box = Math.max(1, box);
    P.srs[it.w] = [box, t + (r==="easy" ? INTERVAL[box] : 1), learned];
    v.tally[r]++; it.graded = true; P.rv = (P.rv||0) + 1;
    touchStreak(); save(); renderStats();
  }
  if (r==="hard" && it.again < 2) v.items.push({w:it.w, again:it.again+1, graded:true});
  v.i++; v.flipped = false;
  renderCards();
}
function renderCardsSummary(){
  const v = view, n = v.items.filter(x => !x.again).length;
  setTimeout(() => announceBadges(checkBadges()), 400);
  const nextDue = learnedWords().length ? Math.min(...learnedWords().map(w => P.srs[w][1])) : today()+1;
  panel.innerHTML = `<div class="summary">
    <div class="label">${esc(v.title)}</div>
    <div class="score">${n} thẻ</div>
    ${streakPill()}
    <div class="tally"><span class="t-hard">😓 Khó: ${v.tally.hard}</span><span class="t-ok">🤔 Tạm ổn: ${v.tally.ok}</span><span class="t-easy">🤩 Dễ: ${v.tally.easy}</span></div>
    <p style="margin:0">${v.tally.hard ? "Các từ khó sẽ quay lại vào ngày mai." : "Tuyệt vời! Bạn nắm khá chắc các từ này."}
      ${dueWords().length ? ` Còn ${dueWords().length} từ đến hạn hôm nay.` : ` Lượt ôn tiếp theo: <b>${nextDue<=today()+1?"ngày mai":fmtDay(nextDue)}</b>.`}</p>
    <div class="actions"><button class="btn primary" data-act="home">Xong</button></div></div>`;
  view = {type:"done", mode:"recall"};
}

/* ---------- plan tab ---------- */
function renderPlan(){
  panel.className = "panel bare";
  const learned = learnedWords(), t = today();
  const strong = learned.filter(w => P.srs[w][0] >= STRONG).length;
  const doneN = Object.keys(P.done).filter(id => LESSONS.some(l=>l.id===id)).length;
  const pct = Math.round(doneN / LESSONS.length * 100);
  const C = 2*Math.PI*26;
  const next7 = Array.from({length:7}, (_,i) => ({d:t+i, n: learned.filter(w => i===0 ? P.srs[w][1]<=t : P.srs[w][1]===t+i).length}));
  const maxN = Math.max(1, ...next7.map(x=>x.n));
  const boxes = Array.from({length:MAX_BOX}, (_,i) => learned.filter(w => P.srs[w][0]===i+1).length);
  const maxB = Math.max(1, ...boxes);
  const calI = ic('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>');
  const steps = [
    ["<b>Mỗi tuần 5 bài, mỗi bài 10 từ gốc.</b> Nên học 1 bài mỗi ngày. Mỗi từ kèm dạng V2/V3 (nếu là động từ), gia đình từ, từ liên quan và 3 câu ví dụ từ dễ đến khó.", "m1"],
    ["<b>Khoảng 20 phút mỗi ngày:</b> 12–15 phút học bài mới (nghe phát âm, đọc to câu ví dụ) và 5 phút Recall các từ đến hạn.", "m2"],
    ["<b>Thứ 7:</b> Recall 7 ngày qua. <b>Chủ nhật:</b> nghỉ, hoặc chỉ ôn các từ đến hạn.", "m3"],
    ["<b>Ôn trước, học mới sau.</b> Nếu hôm nay có hơn 30 từ đến hạn, hãy chỉ ôn và tạm dừng bài mới.", "m4"],
    ["Theo nhịp này, 2000 từ mất khoảng <b>40 tuần</b> (9–10 tháng). Hiện đã mở 2 đợt đầu (8 tuần, 400 từ).", "m5"]
  ];
  panel.innerHTML = `
    <div class="pl-kpis">
      <div class="pk g"><span class="pk-ic">${calI}</span><div class="pk-tx"><b>${doneN}/${LESSONS.length}</b><span>Bài đã hoàn thành</span></div>
        <div class="ring" aria-label="${pct}% số bài"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="#E3EFE7" stroke-width="7"/><circle cx="32" cy="32" r="26" fill="none" stroke="#22A262" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(pct/100*C).toFixed(1)} ${C.toFixed(1)}"/></svg><b>${pct}%</b></div></div>
      <div class="pk w"><span class="pk-ic">${ic('<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5M22 10v6"/>')}</span><div class="pk-tx"><b>${learned.length}</b><span>Từ đã học<br>(đã mở: ${Object.keys(WORDS).length} từ)</span></div></div>
      <div class="pk o"><span class="pk-ic">${ic('<path d="m12 2 3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6 5.8 21l1.4-7L2 9.3l7-.8z"/>')}</span><div class="pk-tx"><b>${learned.length-strong}</b><span>Từ đang ghi nhớ</span></div></div>
      <div class="pk r"><span class="pk-ic">${ic('<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/>')}</span><div class="pk-tx"><b>${strong}</b><span>Từ đã vững<br>(ôn đúng ≥ 4 lần)</span></div></div>
    </div>
    <div class="pl-grid">
      <section class="card pl-card">
        <div class="card-head"><h3>${ic('<path d="M4 20v-6M9 20v-9M14 20v-5M19 20V9"/><path d="m4 10 5-4 5 3 6-5"/>')}Lịch ôn 7 ngày tới</h3><button class="link pill" data-tab="recall">Xem chi tiết →</button></div>
        <div class="drows">${next7.map((x,i) => `<div class="drow ${i===0?"today":""}"><span class="dic">${calI}</span><span>${i===0?"Hôm nay":WEEKDAY[wdOf(x.d)]+" "+fmtDay(x.d)}</span><span class="trk"><i style="width:${x.n/maxN*100}%"></i></span><b>${x.n}</b></div>`).join("")}</div>
        <div class="bx-title">${ic('<path d="M5 20V11M12 20V5M19 20v-7"/>')}Mức ghi nhớ (Hộp 1 → 6)</div>
        <div class="bxs">${boxes.map((n,i) => `<div><span class="n">${n}</span><i style="height:${n/maxB*80}px"></i><span class="k">${i+1}</span></div>`).join("")}</div>
      </section>
      <section class="card pl-card">
        <div class="card-head"><h3>${ic('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>','i-red')}Cách học đề xuất cho người đi làm</h3></div>
        <div class="steps">${steps.map(([tx,img],i) => `<div class="step s${i+1}"><span class="num">${i+1}</span><p>${tx}</p><img src="img/${img}.webp" alt="" loading="lazy"></div>`).join("")}</div>
      </section>
    </div>
    ${renderBadges()}
    <div class="card resetbar">
      <span class="tip">${I.bulb}Xóa toàn bộ tiến độ để học lại từ đầu.</span>
      <div class="confirm" id="reset-area"><button class="btn redline" data-act="reset-ask">${ic('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>')}Xóa tiến độ</button></div>
    </div>`;
}


/* ---------- learner + leaderboard ---------- */
const effStreak = st => st && st.last >= today()-2 ? (st.n||0) : 0;
// Thứ Hai của tuần chứa ngày t (ngày 0 = 01/01/1970 là thứ Năm)
const weekStart = (t = today()) => t - ((t + 3) % 7);
let NO_WEEK = false;   // máy chủ chưa có cột bảng tuần: ghi như cũ
function boardStats(){
  const learned = learnedWords(), wk = weekStart(), valid = id => LESSONS.some(l=>l.id===id);
  return {learned: learned.length, strong: learned.filter(w => P.srs[w][0] >= STRONG).length,
    lessons: Object.keys(P.done).filter(valid).length,
    streak: {n: P.streak.n||0, last: P.streak.last||0},
    week_start: wk, week_learned: learned.filter(w => (P.srs[w][2]||0) >= wk).length,
    week_lessons: Object.entries(P.done).filter(([id, d]) => valid(id) && d >= wk).length,
    badges: Object.keys(P.badges||{}).length};
}
function writeBoard(){
  if (!online || !MY_ID || !DATA) return;
  const st = boardStats();
  if (!st.learned && !st.lessons) return;
  const key = JSON.stringify(st);
  if (key === lastBoard) return;
  lastBoard = key;
  boardWrite = boardWrite.then(async () => {
    const row = {user_id: MY_ID, learned: st.learned, strong: st.strong, lessons: st.lessons,
      streak_n: st.streak.n, streak_last: st.streak.last || 0, updated_at: new Date().toISOString()};
    const wk = {week_start: st.week_start, week_learned: st.week_learned, week_lessons: st.week_lessons, badges: st.badges};
    let { error } = await SB.from("board").upsert(NO_WEEK ? row : Object.assign({}, row, wk));
    if (error && !NO_WEEK && /PGRST204|column/i.test((error.code||"") + " " + (error.message||""))){
      NO_WEEK = true; ({ error } = await SB.from("board").upsert(row));
    }
    if (error) lastBoard = "";
  });
}
const RANK_KEYS = {learned:"Từ đã học", streak:"Chuỗi ngày", lessons:"Bài đã xong", strong:"Từ đã vững"};
const WEEK_KEYS = {wl:"Từ trong tuần", wls:"Bài trong tuần", streak:"Chuỗi ngày"};
let rankBy = "wl", rankScope = "week";
const rankKeys = () => rankScope === "week" ? WEEK_KEYS : RANK_KEYS;
const rankVal = (r, k) => k==="streak" ? effStreak(r.streak) : (k==="wl" || k==="wls") ? (r.wk === weekStart() ? (r[k]||0) : 0) : (r[k]||0);
function rankedBoard(k = rankBy){
  return (BOARD||[]).slice().sort((a,b) => rankVal(b,k)-rankVal(a,k) || (b.learned||0)-(a.learned||0) || (a.t||0)-(b.t||0));
}
function renderMe(){
  const el = $("#me"); if (!el || !ME) return;
  $("#me-av").src = ME.avatarUrl;
  $("#me-name").textContent = ME.name || (ME.id ? "Bạn" : "Khách");
  let sub = ME.id ? "Đang học" : "Chưa đăng nhập";
  if (BOARD && MY_ID){ const i = rankedBoard("learned").findIndex(r => r.id===MY_ID); if (i >= 0) sub = `Hạng #${i+1} · ${BOARD.length} người học`; }
  $("#me-sub").textContent = sub;
  $("#me").title = ($("#me-name").textContent) + " · " + sub;
  $("#mm-av").src = ME.avatarUrl; $("#mm-name").textContent = ME.name || "Bạn"; $("#mm-email").textContent = ME.email || "";
  if (document.activeElement !== $("#mm-input")) $("#mm-input").value = ME.name || "";
  $("#mm-ref").hidden = !ME.refCode;
  if (ME.refCode){
    $("#mm-code").textContent = ME.refCode;
    const n = $("#mm-ref-n");
    if (!n.dataset.flash) n.textContent = ME.refCount ? `Bạn đã giới thiệu ${ME.refCount} người.` : "Gửi mã này cho bạn bè. Họ nhập vào ô \"Mã người giới thiệu\" khi đăng ký.";
  }
  const h = $("#hello");
  if (ME.id){
    h.hidden = false; h.textContent = "";
    h.append("Chào ", Object.assign(document.createElement("b"), {textContent: ME.name || "bạn"}), "!");
    if (BOARD && MY_ID){ const i = rankedBoard("learned").findIndex(r => r.id===MY_ID);
      if (i >= 0) h.append(Object.assign(document.createElement("span"), {className:"rk", textContent:`Hạng #${i+1} / ${BOARD.length} người học`}));
      else h.append(" Học xong bài đầu tiên để lên bảng xếp hạng."); }
  } else h.hidden = true;
}
let rankToken = 0;
async function renderRank(){
  panel.className = "panel bare";
  const tok = ++rankToken;
  const trophy = ic('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>');
  const info = ic('<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/>');
  const K = rankKeys(); if (!(rankBy in K)) rankBy = Object.keys(K)[0];
  const t = today(), ws = weekStart(t), left = ws + 7 - t;
  const head = `<div class="rk-head"><h2>${trophy}Bảng xếp hạng</h2>
    <div class="scope" role="group" aria-label="Phạm vi"><button data-act="rank-scope" data-s="week" aria-pressed="${rankScope==="week"}">Tuần này</button><button data-act="rank-scope" data-s="all" aria-pressed="${rankScope==="all"}">Tất cả</button></div>
    <div class="sorts" role="group" aria-label="Xếp theo">${Object.entries(K).map(([k,l]) => `<button data-act="rank-by" data-k="${k}" aria-pressed="${k===rankBy}">${l}</button>`).join("")}</div></div>
    ${rankScope==="week" ? `<p class="rk-week">📅 Tuần ${fmtDay(ws)} – ${fmtDay(ws+6)} · bảng làm mới vào <b>thứ Hai</b> (${left === 1 ? "ngày mai" : `còn ${left} ngày`}). Ai cũng có cơ hội lên top mỗi tuần!${NO_WEEK ? " <i>(Chủ trang cần chạy lại tệp schema.sql để bật bảng tuần.)</i>" : ""}</p>` : ""}`;
  const note = `<p class="rk-note">${info}<span>Mỗi người chỉ thấy tiến độ chi tiết của riêng mình. Bảng này chỉ hiện các con số tổng: số từ đã học, từ đã vững, số bài đã xong và chuỗi ngày học. Hoàn thành bài học đầu tiên để xuất hiện trên bảng.</span></p>`;
  if (!BOARD){
    panel.innerHTML = `<div class="card rk-wrap">${head}<p class="muted" style="margin:0">Đang tải bảng xếp hạng…</p>${note}</div>`;
    return;
  }
  let rows = rankedBoard();
  if (rankScope === "week") rows = rows.filter(r => rankVal(r, "wl") + rankVal(r, "wls") > 0);
  if (!rows.length){
    panel.innerHTML = rankScope === "week"
      ? `<div class="card rk-wrap">${head}<div class="empty"><h2>Tuần này chưa ai học</h2><p>Hoàn thành một bài học để dẫn đầu bảng xếp hạng tuần!</p><button class="btn primary" data-tab="lesson">Đi đến Bài học</button></div>${note}</div>`
      : `<div class="card rk-wrap">${head}<div class="empty"><h2>Chưa có ai trên bảng</h2><p>Hoàn thành bài học đầu tiên để trở thành người đầu tiên trên bảng xếp hạng.</p><button class="btn primary" data-tab="lesson">Đi đến Bài học</button></div>${note}</div>`;
    return;
  }
  if (rankScope === "week" && rows.length >= 3 && !P.top3){
    const i = rows.findIndex(r => r.id === MY_ID);
    if (i >= 0 && i < 3){ P.top3 = 1; setTimeout(() => announceBadges(checkBadges()), 300); }
  }
  const ps = PROFILES;
  if (tok !== rankToken || tab!=="rank" || view) return;
  const nm = r => (ps[r.id] && ps[r.id].name) || (r.id===MY_ID ? (ME && ME.name) || "Bạn" : "Người học");
  const av = r => (ps[r.id] && ps[r.id].avatarUrl) || "";
  const unit = {learned:"từ", streak:"ngày", lessons:"bài", strong:"từ", wl:"từ", wls:"bài"}[rankBy];
  const top = rows.slice(0,3);
  panel.innerHTML = `<div class="card rk-wrap">${head}
    <div class="podium">${top.map((r,i) => `<div class="pod p${i+1}"><span class="medal">${i+1}</span><img data-av="${i}" alt=""><div class="nm" data-nm="${i}"></div>${r.id===MY_ID?'<span class="you">Bạn</span>':""}<div class="val">${rankVal(r,rankBy)}<small>${unit}</small></div></div>`).join("")}</div>
    <div class="rk-list" role="table" aria-label="Bảng xếp hạng">
      <div class="rk-row hd ${rankScope==="week" ? "wk" : ""}" role="row"><span>#</span><span></span><span>Người học</span>${Object.entries(K).map(([k,l]) => `<span class="${k===rankBy?"on":""}">${l}</span>`).join("")}</div>
      ${rows.map((r,i) => `<div class="rk-row ${rankScope==="week" ? "wk" : ""} ${r.id===MY_ID?"me-row":""}" role="row"><span class="rpos">${i+1}</span><img data-avr="${i}" alt=""><span class="nm" data-nmr="${i}"></span>${Object.keys(K).map(k => `<span class="c ${k===rankBy?"on":""}">${rankVal(r,k)}</span>`).join("")}</div>`).join("")}
    </div>${note}</div>`;
  top.forEach((r,i) => { const im = panel.querySelector(`[data-av="${i}"]`); if (av(r)) im.src = av(r); else im.remove(); panel.querySelector(`[data-nm="${i}"]`).textContent = nm(r); });
  rows.forEach((r,i) => { const im = panel.querySelector(`[data-avr="${i}"]`); if (av(r)) im.src = av(r); else im.style.visibility = "hidden"; const n = panel.querySelector(`[data-nmr="${i}"]`); n.textContent = nm(r); if (r.id===MY_ID){ const y = document.createElement("span"); y.className = "you"; y.textContent = "Bạn"; n.appendChild(y); }
    const bd = r.id===MY_ID ? Object.keys(P.badges||{}).length : r.bd; if (bd){ const c = document.createElement("span"); c.className = "bd-n"; c.title = bd + " huy hiệu"; c.textContent = "🏅" + bd; n.appendChild(c); } });
}


/* ---------- help page + first-run tour ---------- */
const TOUR = [
  {welcome:true, t:"Chào mừng bạn đến với Vocabulary Challenge!",
   d:"Nơi người đi làm học <b>2000 từ tiếng Anh cốt lõi</b>: những từ gặp nhiều nhất trong email, cuộc họp và giao tiếp hằng ngày.",
   goals:[["10 từ mỗi bài, 5 bài mỗi tuần","chỉ khoảng 20 phút mỗi ngày"],["Ôn lại đúng lúc sắp quên","nhớ lâu, không phải học vẹt"],["Mục tiêu: 2000 từ sau 40 tuần","tự tin đọc, viết và nói tiếng Anh ở nơi làm việc"]]},
  {ic:'<path d="m5 12 5 5L20 7"/>',
   t:"Bắt đầu từ Nhiệm vụ hôm nay", d:"Thẻ ở đầu trang cho biết hôm nay cần <b>ôn bao nhiêu từ</b> và <b>học bài nào</b>, kèm số phút ước tính. Bấm nút trong thẻ để làm ngay, xong việc nào thẻ tích xanh việc đó."},
  {ic:'<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.5A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
   t:"Bấm vào từ để học", d:"Bấm một từ trong đám mây để xem nghĩa, phiên âm, V1–V2–V3, gia đình từ và 3 câu ví dụ từ dễ đến khó. Bấm loa để nghe. Từ nào đã biết chắc thì bấm <b>Tôi biết từ này rồi</b> để bỏ qua khi kiểm tra."},
  {ic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
   t:"Hội thoại và luyện nói", d:"Dưới thẻ từ có một đoạn <b>hội thoại công sở</b> dùng lại 10 từ của bài. Bấm <b>Nghe cả đoạn</b>, rồi bấm micro 🎤 và đọc to: trang sẽ chấm bạn nói giống câu mẫu bao nhiêu phần trăm."},
  {ic:'<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
   t:"Hoàn thành bài để lưu từ", d:"Bấm <b>Kiểm tra nhanh & hoàn thành</b> ở cuối trang: có chọn nghĩa, nghe chọn từ và điền từ vào câu. Câu sai được hỏi lại cuối lượt. Xong bài, 10 từ vào lịch ôn và bạn thấy ngay thành tích của mình."},
  {ic:'<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
   t:"Ôn bằng thẻ lật ở Recall", d:"Từ ngày hôm sau, vào <b>Recall</b> để ôn các từ đến hạn. Tự nhớ nghĩa, lật thẻ để kiểm tra, rồi chọn Khó, Tạm ổn hoặc Dễ. Trang tự xếp lịch ôn tiếp theo cho từng từ."},
  {ic:'<path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 8 0 4 3 7 7 7z"/>',
   t:"Giữ chuỗi, nhận huy hiệu", d:"Học mỗi ngày để tăng <b>chuỗi ngày</b> 🔥. Lỡ bận 1 ngày đã có <b>ngày nghỉ phép</b> giữ chuỗi. Thi đua trên <b>bảng xếp hạng tuần</b>, sưu tầm <b>huy hiệu</b>, và bấm <b>🔔 Nhắc học</b> để được nhắc qua email hoặc lịch."}
];
// Người đã xem hướng dẫn bản cũ sẽ thấy màn "Có gì mới" một lần
const TOUR_VERSION = "2";
const WHATS_NEW = {welcome:true, t:"Có gì mới trên Vocabulary Challenge?",
  d:"Trang vừa có thêm nhiều tính năng giúp bạn học vui hơn và đều đặn hơn:",
  goals:[["Nhiệm vụ hôm nay, ngày nghỉ phép","biết ngay hôm nay cần làm gì; lỡ 1 ngày vẫn giữ chuỗi"],
         ["Hội thoại công sở và luyện nói 🎤","nghe 10 từ trong tình huống thật, đọc to để được chấm"],
         ["Bảng xếp hạng tuần, huy hiệu, nhắc học 🔔","thi đua mỗi tuần, sưu tầm huy hiệu, nhắc học qua email hoặc lịch"]]};
let tourNew = false;
let tourStep = 0;
const tourKey = () => "vc-tour-done-" + (MY_ID || "guest");
function openTour(whatsNew){
  tourStep = 0; tourNew = !!whatsNew;
  let el = $("#tour");
  if (!el){
    el = document.createElement("div"); el.id = "tour"; el.className = "tour";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "tour-t");
    document.body.appendChild(el);
  }
  el.hidden = false; drawTour();
}
function drawTour(){
  const st = tourStep === 0 && tourNew ? WHATS_NEW : TOUR[tourStep], last = tourStep === TOUR.length - 1, steps = TOUR.filter(x => !x.welcome).length, n = TOUR.slice(0, tourStep+1).filter(x => !x.welcome).length;
  const top = st.welcome
    ? `<img class="tour-owl" src="img/owl.webp" width="216" height="174" alt="">
       <h3 id="tour-t">${st.t}</h3><p>${st.d}</p>
       <ul class="tour-goals">${st.goals.map(([b,sm], i) => `<li><span>${i+1}</span><div><b>${b}</b><small>${sm}</small></div></li>`).join("")}</ul>`
    : `<span class="tour-ic">${ic(st.ic)}</span>
       <span class="tour-step">Bước ${n} / ${steps}</span>
       <h3 id="tour-t">${st.t}</h3><p>${st.d}</p>`;
  $("#tour").innerHTML = `<div class="tour-card${st.welcome ? " welcome" : ""}">
    ${top}
    <div class="tour-dots">${TOUR.map((_,i) => `<i class="${i===tourStep?"on":""}"></i>`).join("")}</div>
    <div class="tour-btns">
      ${tourStep ? `<button class="btn ghost" data-act="tour-prev">← Quay lại</button>` : `<button class="btn ghost" data-act="tour-skip">Bỏ qua</button>`}
      <button class="btn primary" data-act="${last?"tour-skip":"tour-next"}">${last ? "Bắt đầu học" : st.welcome ? "Xem cách học →" : "Tiếp →"}</button>
    </div></div>`;
  $("#tour .btn.primary").focus();
}
/* ---------- xóa tài khoản ---------- */
function openDelete(){
  toggleMenu(false);
  let el = $("#del-dlg");
  if (!el){
    el = document.createElement("div"); el.id = "del-dlg"; el.className = "tour";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "del-t");
    document.body.appendChild(el);
  }
  el.innerHTML = `<div class="tour-card del-card">
    <span class="tour-ic del-ic">${ic('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>')}</span>
    <h3 id="del-t">Xóa tài khoản?</h3>
    <p>Thao tác này <b>không thể hoàn tác</b>. Những dữ liệu sau sẽ bị xóa vĩnh viễn:</p>
    <ul class="del-list">
      <li>Tài khoản <b class="del-email"></b> và mật khẩu</li>
      <li>Toàn bộ tiến độ học, lịch ôn và chuỗi ngày học</li>
      <li>Tên và số liệu của bạn trên bảng xếp hạng</li>
      <li>Mã giới thiệu của bạn</li>
    </ul>
    <label class="del-confirm" for="del-input">Gõ <b>XOA</b> để xác nhận</label>
    <input id="del-input" class="del-input" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XOA">
    <p class="del-msg" id="del-msg" role="alert"></p>
    <div class="tour-btns">
      <button class="btn ghost" data-act="del-cancel">Giữ tài khoản</button>
      <button class="btn red" data-act="del-confirm" disabled>Xóa vĩnh viễn</button>
    </div></div>`;
  el.querySelector(".del-email").textContent = (ME && ME.email) || "";
  el.hidden = false;
  const inp = $("#del-input"), btn = el.querySelector('[data-act="del-confirm"]');
  inp.addEventListener("input", () => { btn.disabled = !/^X[OÓ]A$/i.test(inp.value.trim()); });
  inp.addEventListener("keydown", e => { if (e.key === "Enter" && !btn.disabled) btn.click(); });
  inp.focus();
}
function closeDelete(){ const el = $("#del-dlg"); if (el && !el.dataset.busy) el.hidden = true; }
async function confirmDelete(){
  const el = $("#del-dlg"), btn = el.querySelector('[data-act="del-confirm"]'), msg = $("#del-msg");
  el.dataset.busy = "1"; btn.disabled = true; btn.textContent = "Đang xóa…"; msg.textContent = "";
  const { error } = await SB.rpc("delete_my_account");
  if (error){
    delete el.dataset.busy; btn.disabled = false; btn.textContent = "Xóa vĩnh viễn";
    msg.textContent = /delete_my_account|PGRST202|schema cache|could not find/i.test(String(error.message||"") + error.code)
      ? "Máy chủ chưa hỗ trợ xóa tài khoản. Chủ trang cần chạy lại tệp supabase/schema.sql trong Supabase."
      : /fetch|network/i.test(String(error.message||"")) ? "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại."
      : "Chưa xóa được tài khoản, vui lòng thử lại sau.";
    return;
  }
  clearTimeout(saveTimer); MY_ID = null;   // không đồng bộ lại tiến độ sau khi đã xóa
  try{ ["vc-progress-" + ME.id, "vc-tour-done-" + ME.id].forEach(k => localStorage.removeItem(k)); }catch(e){}
  try{ await SB.auth.signOut({ scope: "local" }); }catch(e){}
  location.replace("login.html?deleted=1");
}

function closeTour(){ const el = $("#tour"); if (el) el.hidden = true; try{ localStorage.setItem(tourKey(), TOUR_VERSION); }catch(e){} }
function maybeTour(){
  let done = TOUR_VERSION; try{ done = localStorage.getItem(tourKey()); }catch(e){}
  if (!done) setTimeout(() => openTour(false), 600);
  else if (done !== TOUR_VERSION) setTimeout(() => openTour(true), 600);
}

function renderHelp(){
  panel.className = "panel bare";
  const faq = [
    ["Mã giới thiệu là gì? Tôi xem mã của mình ở đâu?", "Mỗi tài khoản có một mã riêng gồm <b>tên gọi viết không dấu</b> và 8 ký tự ngẫu nhiên. Ví dụ bạn tên Chí Nhân thì mã có dạng <b>NHAN-AB12CD34</b>. Mã giữ nguyên kể cả khi bạn đổi tên hiển thị. Bấm vào <b>avatar ở góc phải</b> để xem mã, bấm <b>Sao chép</b> để gửi mã, hoặc <b>Sao chép link mời</b> để gửi link đăng ký có điền sẵn mã. Bạn bè nhập mã vào ô <b>Mã người giới thiệu</b> khi đăng ký (ô này không bắt buộc). Số người bạn đã giới thiệu cũng hiện ngay dưới mã."],
    ["Làm sao để được nhắc học mỗi ngày?", "Bấm <b>🔔 Nhắc học</b> ở thẻ Nhiệm vụ hôm nay (hoặc mục <b>Nhắc học hằng ngày</b> trong menu ảnh đại diện), chọn giờ, rồi chọn cách nhắc: <b>email</b> (chỉ gửi những ngày bạn chưa học, có link tắt ở cuối thư) và/hoặc <b>thêm sự kiện lặp lại vào lịch</b> Google Calendar, iPhone, Outlook."],
    ["Bảng xếp hạng tuần và huy hiệu là gì?", "Bảng <b>Tuần này</b> tính số từ và số bài bạn học từ thứ Hai, tự làm mới mỗi thứ Hai, nên người mới cũng có cơ hội lên top. Bảng <b>Tất cả</b> tính từ trước tới nay. <b>Huy hiệu</b> được trao khi bạn đạt cột mốc: số từ, chuỗi ngày, điểm tuyệt đối, chăm ôn, luyện nói, top 3 tuần… Xem tất cả ở cuối trang <b>Lộ trình</b>."],
    ["Hội thoại công sở và luyện nói dùng thế nào?", "Mỗi bài có một đoạn <b>hội thoại ở nơi làm việc</b> dùng lại đủ 10 từ của bài, nằm dưới thẻ từ. Bấm <b>Nghe cả đoạn</b> để nghe, bấm vào từ được tô màu để xem lại thẻ từ. Bấm nút <b>micro</b> 🎤 (trên thẻ từ hoặc từng câu hội thoại) rồi đọc to: trình duyệt nhận giọng nói và chấm xem bạn nói giống câu mẫu bao nhiêu phần trăm. Luyện nói chạy tốt nhất trên Chrome và Edge; lần đầu trình duyệt sẽ hỏi quyền dùng micro."],
    ["Nút “Tôi biết từ này rồi” dùng để làm gì?", "Nếu đã biết chắc một từ, bấm nút này trên thẻ từ. Từ đó được <b>bỏ qua trong bài kiểm tra</b> và tính là đã học, nhưng vẫn được hỏi lại sau <b>7 ngày</b> để chắc bạn còn nhớ. Bấm nhầm thì chọn <b>Bỏ đánh dấu</b>."],
    ["Lỡ bận một ngày thì chuỗi ngày học có mất không?", "Không. Mỗi 7 ngày bạn có <b>1 ngày nghỉ phép</b>: bỏ học đúng 1 ngày, hôm sau học tiếp thì chuỗi vẫn được giữ. Nếu đã dùng ngày nghỉ phép trong 7 ngày qua, hoặc nghỉ từ 2 ngày trở lên, chuỗi sẽ bắt đầu lại từ 1. Xem số ngày nghỉ phép còn lại ở thẻ <b>Nhiệm vụ hôm nay</b>."],
    ["Tôi đã xem hết từ nhưng “Từ đã học” vẫn là 0?", "Từ chỉ được tính là đã học khi bạn làm xong phần <b>Kiểm tra nhanh &amp; hoàn thành</b> ở cuối bài. Xem từ thôi thì chưa được tính."],
    ["Vì sao Recall báo 0 từ cần ôn?", "Lượt ôn đầu tiên của một bài là <b>ngày hôm sau</b>. Nếu muốn ôn ngay trong ngày, dùng thẻ <b>Recall 7 ngày qua</b>: thẻ này có cả các từ vừa học hôm nay."],
    ["Chọn Khó, Tạm ổn hay Dễ thì khác nhau thế nào?", "<b>Khó:</b> thẻ quay lại cuối lượt và được ôn lại ngày mai. <b>Tạm ổn:</b> giữ mức nhớ, ôn lại sau 1 ngày. <b>Dễ:</b> lên một mức nhớ, lịch ôn giãn dần ra 3, 7, 14, 30, 60 ngày. Hãy chọn thật lòng để lịch ôn đúng với trí nhớ của bạn."],
    ["Học trên điện thoại và máy tính có chung tiến độ không?", "Có. Tiến độ được lưu theo tài khoản. Bạn chỉ cần đăng nhập cùng một email trên mọi thiết bị."],
    ["Dòng trạng thái báo “mất kết nối” hoặc “chưa lưu được”?", "Tiến độ vẫn được giữ tạm trên máy bạn và sẽ tự đồng bộ khi kết nối lại. Nếu báo lỗi kéo dài, hãy chụp màn hình dòng trạng thái gửi cho người quản lý trang."],
    ["Giọng đọc khó nghe?", "Bấm ảnh đại diện ở góc phải, vào mục <b>Giọng đọc</b> để chọn giọng khác và tốc độ. Xem mục <b>Chọn giọng đọc</b> ở phía trên để biết cách cài thêm giọng tự nhiên cho máy của bạn."],
    ["Làm sao đổi tên hiện trên bảng xếp hạng?", "Bấm ảnh đại diện ở góc phải, sửa ô <b>Tên hiển thị</b> rồi bấm <b>Lưu</b>."],
    ["Làm sao xóa tài khoản và dữ liệu của tôi?", "Bấm ảnh đại diện ở góc phải, chọn <b>Xóa tài khoản</b>, gõ <b>XOA</b> để xác nhận. Tài khoản, tiến độ học, tên trên bảng xếp hạng và mã giới thiệu của bạn bị xóa ngay và không khôi phục được. Xem thêm <a href=\"privacy.html\">Chính sách quyền riêng tư</a>."],
    ["Cài trang lên màn hình điện thoại như một ứng dụng?", "<b>iPhone (Safari):</b> bấm nút Chia sẻ → <i>Thêm vào MH chính</i>. <b>Android (Chrome):</b> bấm ⋮ → <i>Thêm vào màn hình chính</i>. Biểu tượng sẽ nằm trên màn hình, mở nhanh như một app."],
    ["Quên mật khẩu?", "Ở trang đăng nhập, bấm <b>Quên mật khẩu?</b>, nhập email và mở link trong email để đặt mật khẩu mới."]
  ];
  panel.innerHTML = `
    <div class="card hp-head">
      <div><h2>${ic('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>')}Hướng dẫn sử dụng</h2>
      <p class="muted">Mọi điều cần biết để học đều đặn mỗi ngày với Vocabulary Challenge.</p></div>
      <button class="btn primary" data-act="tour">▶ Xem lại hướng dẫn nhanh</button>
    </div>

    <section class="card hp-day">
      <h3>Mỗi ngày 20 phút</h3>
      <div class="hp-steps">
        <div class="hp-step s1"><b>1</b><div><h4>Mở Nhiệm vụ hôm nay</h4><p>Thẻ ở đầu trang <b>Bài học</b> cho biết hôm nay cần ôn bao nhiêu từ và nên học bài nào. Làm theo thứ tự: ôn trước, học sau.</p></div></div>
        <div class="hp-step s2"><b>2</b><div><h4>Ôn từ đến hạn · ~5 phút</h4><p>Bấm <b>Ôn ngay</b> (hoặc vào <b>Recall</b> → <i>Ôn đến hạn hôm nay</i>) để giữ các từ cũ trong trí nhớ.</p></div></div>
        <div class="hp-step s3"><b>3</b><div><h4>Học 1 bài mới · ~15 phút</h4><p>Bấm từng từ, nghe và đọc to câu ví dụ, nghe <b>hội thoại công sở</b>, luyện nói với micro 🎤, rồi bấm <b>Kiểm tra nhanh &amp; hoàn thành</b>.</p></div></div>
      </div>
      <p class="muted hp-note">Mỗi tuần 5 bài. Thứ 7 dùng <b>Recall 7 ngày qua</b> để ôn cả tuần. Nếu hôm nay có hơn 30 từ đến hạn, hãy chỉ ôn và tạm dừng bài mới.</p>
    </section>

    <div class="hp-grid">
      <section class="card hp-f"><h3>${ic('<path d="m5 12 5 5L20 7"/>')}Nhiệm vụ hôm nay</h3><ul>
        <li>Hai việc mỗi ngày: <b>ôn từ đến hạn</b> và <b>học bài mới</b>, kèm số phút ước tính và nút làm ngay.</li>
        <li>Xong việc nào, việc đó được tích xanh. Xong cả hai, thẻ báo <b>Xong nhiệm vụ hôm nay! 🎉</b></li>
        <li>Ngọn lửa ở góc thẻ là <b>chuỗi ngày</b>: sáng lên khi hôm nay bạn đã học.</li></ul></section>
      <section class="card hp-f"><h3>${I.chat}Bài học</h3><ul>
        <li>Đổi tuần bằng nút <b>‹ ›</b> trên thẻ tuần màu xanh, hoặc bấm các chấm để nhảy tới tuần bất kỳ. Chọn bài ở các thẻ <b>Bài 1–5</b>.</li>
        <li>Bấm từ trong đám mây để xem nghĩa, phiên âm, dạng động từ, gia đình từ, từ liên quan và 3 câu ví dụ <b>A1 → A2 → B1</b>.</li>
        <li>Đã biết chắc một từ? Bấm <b>Tôi biết từ này rồi</b>: từ được bỏ qua khi kiểm tra và hỏi lại sau 7 ngày.</li></ul></section>
      <section class="card hp-f"><h3>${ic('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>')}Hội thoại &amp; luyện nói</h3><ul>
        <li>Mỗi bài có một <b>hội thoại công sở</b> dùng lại 10 từ. Bấm <b>Nghe cả đoạn</b>, hoặc bấm loa ở từng câu.</li>
        <li>Bấm từ được tô vàng để mở lại thẻ từ. Bấm <b>Ẩn bản dịch</b> để tự thử thách.</li>
        <li>Bấm micro 🎤 rồi đọc to: từ <b>85%</b> trở lên là chuẩn. Chạy tốt nhất trên <b>Chrome, Edge</b>; lần đầu trình duyệt sẽ hỏi quyền dùng micro.</li></ul></section>
      <section class="card hp-f"><h3>${I.bolt}Bài tập &amp; kiểm tra</h3><ul>
        <li><b>Bài tập nhanh:</b> 10 câu điền từ còn thiếu, để luyện tập, không ảnh hưởng lịch ôn. Bấm các ô số để <b>xem lại</b> câu đã làm (ô xanh đúng, ô đỏ sai), dùng <b>‹ Câu trước / Câu tiếp ›</b> để di chuyển.</li>
        <li><b>Kiểm tra cuối bài:</b> trộn chọn nghĩa, nghe chọn từ và điền từ vào câu. Câu sai được hỏi lại cuối lượt.</li>
        <li>Xong bài, màn ăn mừng cho biết điểm, chuỗi ngày, số từ, thứ hạng và huy hiệu mới.</li></ul></section>
      <section class="card hp-f"><h3>${ic('<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>')}Recall · thẻ lật</h3>
        <table class="hp-t"><tr><td><span class="hp-chip hard">😓 Khó</span></td><td>Ôn lại ngay cuối lượt và ngày mai</td></tr>
        <tr><td><span class="hp-chip ok">🤔 Tạm ổn</span></td><td>Ôn lại sau 1 ngày</td></tr>
        <tr><td><span class="hp-chip easy">🤩 Dễ</span></td><td>Giãn lịch: 3 → 7 → 14 → 30 → 60 ngày</td></tr></table>
        <p class="muted">Mặt trước có 3 câu ví dụ tiếng Anh, mặt sau có nghĩa và bản dịch.</p></section>
      <section class="card hp-f"><h3>${ic('<path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 8 0 4 3 7 7 7z"/>')}Chuỗi ngày &amp; nghỉ phép</h3><ul>
        <li><b>Ngày liên tiếp</b> tăng khi bạn học hoặc ôn ít nhất một lần mỗi ngày.</li>
        <li>Mỗi 7 ngày có <b>1 ngày nghỉ phép</b>: bỏ học đúng 1 ngày, hôm sau học tiếp thì chuỗi vẫn giữ.</li>
        <li>Thẻ Nhiệm vụ hôm nay cho biết còn ngày nghỉ phép không, và nhắc khi bạn cần học để giữ chuỗi.</li></ul></section>
      <section class="card hp-f"><h3>${ic('<circle cx="12" cy="9" r="6"/><path d="m8.5 14-1.5 8 5-3 5 3-1.5-8"/>')}Xếp hạng &amp; huy hiệu</h3><ul>
        <li><b>Tuần này:</b> xếp theo số từ học từ thứ Hai, làm mới mỗi thứ Hai, ai cũng có cơ hội lên top. <b>Tất cả:</b> tính từ trước tới nay.</li>
        <li><b>19 huy hiệu</b> cho các cột mốc: số bài, số từ, chuỗi ngày, điểm tuyệt đối, chăm ôn, luyện nói, top 3 tuần.</li>
        <li>Xem huy hiệu và tiến độ ở cuối trang <b>Lộ trình</b>, cùng lịch ôn 7 ngày tới và mức ghi nhớ của các từ.</li></ul></section>
      <section class="card hp-f"><h3>🔔 Nhắc học hằng ngày</h3><ul>
        <li>Bấm <b>🔔 Nhắc học</b> ở thẻ Nhiệm vụ hôm nay, hoặc mục <b>Nhắc học hằng ngày</b> trong menu ảnh đại diện, rồi chọn giờ.</li>
        <li><b>Email:</b> chỉ gửi những ngày bạn chưa học, có số từ cần ôn và link tắt ở cuối thư.</li>
        <li><b>Lịch:</b> thêm sự kiện lặp lại mỗi ngày vào Google Calendar, hoặc tải tệp lịch cho iPhone, Outlook.</li></ul>
        <button class="btn sm primary" data-act="remind-open">Cài đặt nhắc học</button></section>
      <section class="card hp-f"><h3>${ic('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>')}Giọng đọc &amp; phím tắt</h3><ul>
        <li>Bấm ảnh đại diện → <b>Giọng đọc</b> để chọn giọng và tốc độ. <button class="link" data-act="help-voice">Xem hướng dẫn chi tiết ↓</button></li>
        <li>Trên máy tính: <b>1–4</b> chọn đáp án, <b>Enter</b> kiểm tra hoặc sang câu tiếp, <b>Space</b> lật thẻ, <b>1 2 3</b> đánh giá thẻ.</li></ul></section>
    </div>

    <section class="card hp-voice" id="help-voice">
      <h3>${ic('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>')}Chọn giọng đọc</h3>
      <p class="muted">Giọng đọc lấy từ chính thiết bị và trình duyệt bạn đang dùng, nên mỗi máy có danh sách giọng khác nhau. Trang tự chọn giọng nghe rõ nhất, và bạn có thể đổi bất cứ lúc nào.</p>
      <div class="hp-steps">
        <div class="hp-step s1"><b>1</b><div><h4>Mở mục Giọng đọc</h4><p>Bấm <b>ảnh đại diện</b> ở góc trên bên phải. Trong menu, tìm mục <b>Giọng đọc</b>.</p></div></div>
        <div class="hp-step s2"><b>2</b><div><h4>Chọn giọng</h4><p>Mở danh sách giọng. Giọng có dấu <b>★</b> là giọng trang đề xuất. Giọng có chữ <b>“tự nhiên”</b> nghe giống người thật nhất. Chọn xong, trang đọc thử ngay.</p></div></div>
        <div class="hp-step s3"><b>3</b><div><h4>Chỉnh tốc độ</h4><p>Chọn <b>Chậm</b>, <b>Vừa</b> hoặc <b>Bình thường</b>, rồi bấm <b>▶ Nghe thử</b>. Lựa chọn được nhớ trên thiết bị này.</p></div></div>
      </div>
      <h4 class="hp-sub">Muốn giọng hay hơn? Cài thêm giọng cho máy</h4>
      <div class="hp-dev">
        <div><b>Máy tính Windows</b><p>Dùng trình duyệt <b>Microsoft Edge</b>: có sẵn các giọng tự nhiên rất giống người thật như <i>Aria, Jenny, Guy (Natural)</i>, không cần cài thêm. Trên Chrome, chọn giọng <i>Google US English</i>.</p></div>
        <div><b>Máy Mac</b><p>Vào <b>Cài đặt hệ thống → Trợ năng → Nội dung được đọc → Giọng hệ thống → Quản lý giọng</b>. Ở mục Tiếng Anh (Mỹ), tải giọng <i>Ava</i> hoặc <i>Samantha</i> bản <b>Nâng cao</b>.</p></div>
        <div><b>iPhone, iPad</b><p>Vào <b>Cài đặt → Trợ năng → Nội dung được đọc → Giọng nói → Tiếng Anh</b>. Tải giọng <i>Ava</i> hoặc <i>Samantha</i> bản <b>Nâng cao</b>.</p></div>
        <div><b>Điện thoại Android</b><p>Vào <b>Cài đặt → Hệ thống → Ngôn ngữ → Đầu ra chuyển văn bản thành giọng nói</b>. Chọn công cụ của <b>Google</b>, mở phần cài đặt và tải dữ liệu giọng <i>Tiếng Anh (Mỹ)</i>.</p></div>
      </div>
      <p class="hp-note muted">Cài giọng mới xong, hãy <b>đóng hẳn và mở lại trình duyệt</b> để giọng mới xuất hiện trong danh sách. Tên các mục cài đặt có thể khác đôi chút tùy phiên bản máy.</p>
    </section>

    <section class="card hp-faq"><h3>Câu hỏi thường gặp</h3>
      ${faq.map(([q,a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}
    </section>`;
}

/* ---------- events ---------- */
document.addEventListener("change", e => {
  if (e.target.id === "mm-voice"){ prefSet(VOICE_KEY, e.target.value); say("Hello! This is my voice."); }
  else if (e.target.id === "mm-rate"){ prefSet(RATE_KEY, e.target.value); say("This is my speaking speed."); }
});
function toggleMenu(open){
  const m = $("#me-menu"); if (!m) return;
  m.hidden = !open; $("#me").setAttribute("aria-expanded", String(open));
  if (open){ $("#mm-msg").textContent = ""; renderMe(); fillVoiceMenu(); checkAdmin(); }
}
document.addEventListener("click", e => {
  if (!e.target.closest(".me-wrap") && $("#me-menu") && !$("#me-menu").hidden) toggleMenu(false);
  if (e.target.closest("#me-menu [data-tab]")) toggleMenu(false);
  const s = e.target.closest("[data-say]"); if (s){ say(s.dataset.say); return; }
  const mic = e.target.closest("[data-mic]"); if (mic){ listen(mic); return; }
  const dw = e.target.closest("[data-dw]");
  if (dw && WORDS[dw.dataset.dw]){ sel = dw.dataset.dw; selFam = null; renderLesson(); setTimeout(() => { const d = $("#detail"); if (d) d.scrollIntoView({behavior:"smooth", block:"center"}); }, 40); return; }
  const tb = e.target.closest("[data-tab]"); if (tb){ setTab(tb.dataset.tab); return; }
  const cw = e.target.closest(".cw"); if (cw){ selectWord(cw.dataset.word, cw.dataset.fam || null); return; }
  const wb = e.target.closest("[data-week]"); if (wb){ pickWeek = +wb.dataset.week; renderLesson(); return; }
  const ls = e.target.closest("[data-lesson]");
  if (ls){ P.cur = ls.dataset.lesson; pickWeek = lessonById(P.cur).week; sel = null; save(); view = null; renderLesson(); return; }
  const op = e.target.closest("[data-opt]"); if (op){ answerOpt(+op.dataset.opt); return; }
  const qb = e.target.closest("[data-q]"); if (qb){ answerQuick(+qb.dataset.q); return; }
  const qg = e.target.closest("[data-qgo]"); if (qg){ quickState(lessonById(P.cur)).i = +qg.dataset.qgo; renderQuick(); return; }
  const wg = e.target.closest("[data-wkgo]"); if (wg){ pickWeek = +wg.dataset.wkgo; renderLesson(); return; }
  const rb = e.target.closest("[data-r]"); if (rb){ rateCard(rb.dataset.r); return; }
  const a = e.target.closest("[data-act]"); if (!a) return;
  const act = a.dataset.act;
  if (act==="tour"){ openTour(false); }
  else if (act==="ann-close"){ try{ localStorage.setItem("vc-ann-hidden", String(ANN && ANN.id)); }catch(e){} $("#announce").hidden = true; }
  else if (act==="del-open"){ openDelete(); }
  else if (act==="del-cancel"){ closeDelete(); }
  else if (act==="del-confirm"){ confirmDelete(); }
  else if (act==="help-voice"){ toggleMenu(false); if (tab!=="help" || view) setTab("help"); setTimeout(() => { const v = $("#help-voice"); if (v) v.scrollIntoView({behavior:"smooth", block:"start"}); }, 60); }
  else if (act==="tour-next"){ tourStep = Math.min(TOUR.length-1, tourStep+1); drawTour(); }
  else if (act==="tour-prev"){ tourStep = Math.max(0, tourStep-1); drawTour(); }
  else if (act==="tour-skip"){ closeTour(); }
  else if (act==="me-toggle"){ toggleMenu($("#me-menu").hidden); }
  else if (act==="logout"){ toggleMenu(false); SB.auth.signOut().finally(() => location.replace("login.html")); }
  else if (act==="save-name"){
    const v = $("#mm-input").value.trim().slice(0, 40), msg = $("#mm-msg");
    if (!v){ msg.textContent = "Tên không được để trống."; return; }
    SB.from("profiles").update({display_name: v}).eq("id", MY_ID).then(({error}) => {
      if (error){ msg.textContent = "Chưa lưu được, vui lòng thử lại."; return; }
      ME.name = v; if (ME.avatarUrl.startsWith("data:")) ME.avatarUrl = avatarFor(MY_ID, v);
      PROFILES[MY_ID] = {name: v, avatarUrl: ME.avatarUrl}; msg.textContent = "Đã lưu tên mới.";
      renderMe(); if (tab==="rank" && !view) renderRank();
    });
  }
  else if (act==="copy-code" || act==="copy-invite"){
    const text = act==="copy-code" ? ME.refCode : inviteLink(), n = $("#mm-ref-n");
    copyText(text).then(ok => {
      n.dataset.flash = "1";
      n.textContent = ok ? (act==="copy-code" ? "Đã sao chép mã " + ME.refCode + "." : "Đã sao chép link mời. Bạn bè mở link sẽ thấy sẵn mã của bạn.") : "Không sao chép được, hãy bôi đen để chép: " + text;
      clearTimeout(n._t); n._t = setTimeout(() => { delete n.dataset.flash; renderMe(); }, 2600);
    });
  }
  else if (act==="voice-test"){ say("Nice to meet you. Let's learn some new words today."); }
  else if (act==="rank-by"){ rankBy = a.dataset.k; renderRank(); }
  else if (act==="rank-scope"){ rankScope = a.dataset.s; rankBy = rankScope === "week" ? "wl" : "learned"; renderRank(); }
  else if (act==="flip"){ if (view && view.type==="cards"){ view.flipped = !view.flipped; const f = $(".flip"); f.classList.toggle("on", view.flipped); f.setAttribute("aria-pressed", view.flipped); if (view.flipped) say(view.items[view.i].w); } }
  else if (act==="week-next"){ pickWeek = Math.min(WEEKS.length, pickWeek + 1); renderLesson(); }
  else if (act==="week-prev"){ pickWeek = Math.max(1, pickWeek - 1); renderLesson(); }
  else if (act==="fam-toggle"){ famOpen = !famOpen; renderFam(WORDS[sel]); }
  else if (act==="q-next"){ const st = quickState(lessonById(P.cur)); st.i++; renderQuick(); }
  else if (act==="q-prev"){ const st = quickState(lessonById(P.cur)); st.i--; renderQuick(); }
  else if (act==="q-reset"){ QS[P.cur] = {i: 0, items: []}; renderQuick(); }
  else if (act==="lesson-check"){ startLessonCheck(); }
  else if (act==="check") answerText();
  else if (act==="hint"){ const it = view.items[view.i]; if (view.hints < expected(it).length-1){ view.hints = Math.max(1,view.hints)+1; updateMask(); $("#ans")?.focus(); } }
  else if (act==="next"){ view.i++; renderQuiz(); }
  else if (act==="quit" || act==="back"){ view = null; rerender(); }
  else if (act==="dlg-play"){ dlgPlayAll(); }
  else if (act==="dlg-vi"){ const on = prefGet("vc-dlg-vi","1") !== "1"; prefSet("vc-dlg-vi", on ? "1" : "0"); const c = $("#dlg"); if (c) c.classList.toggle("no-vi", !on); a.textContent = (on ? "Ẩn" : "Hiện") + " bản dịch"; }
  else if (act==="remind-open"){ openRemind(); }
  else if (act==="rm-close"){ closeRemind(); }
  else if (act==="rm-save"){ saveRemind(); }
  else if (act==="rm-ics"){ const h = +$("#rm-hour").value; prefSet("vc-cal-hour", String(h)); downloadIcs(h); }
  else if (act==="home"){ setTab("lesson"); window.scrollTo({top:0, behavior:"smooth"}); }
  else if (act==="know" || act==="unknow"){ toggleKnown(sel, act==="know"); }
  else if (act==="go-lesson"){ const id = a.dataset.id; if (id && id!==P.cur){ P.cur = id; pickWeek = lessonById(id).week; sel = null; save(); } view = null; tab = "lesson"; renderLesson(); setTimeout(() => { const g = $(".lgrid"); if (g) g.scrollIntoView({behavior:"smooth", block:"start"}); }, 50); }
  else if (act==="goto-next"){ const nx = nextLesson(lessonById(P.cur)); if (nx){ P.cur = nx.id; pickWeek = nx.week; sel = null; save(); } view = null; setTab("lesson"); }
  else if (act==="recall-due") startRecall(dueWords(), "Ôn đến hạn hôm nay");
  else if (act==="recall-week") startRecall(learnedWords().filter(w => P.srs[w][2] >= today()-6), "Recall 7 ngày qua");
  else if (act==="recall-wk"){ const n = +a.dataset.wk; startRecall(learnedWords().filter(w => lessonById(WORDS[w].lesson).week===n), "Ôn tuần " + n); }
  else if (act==="reset-ask") $("#reset-area").innerHTML = `<span style="font-size:14px;font-weight:600">Xóa hết tiến độ? Không thể hoàn tác.</span><button class="btn red" data-act="reset-yes">Xóa</button><button class="btn ghost" data-act="reset-no">Hủy</button>`;
  else if (act==="reset-no") renderPlan();
  else if (act==="reset-yes"){ P = fresh(); save(); sel = null; renderStats(); renderPlan(); }
});
document.addEventListener("keydown", e => {
  if ($("#del-dlg") && !$("#del-dlg").hidden){ if (e.key==="Escape") closeDelete(); return; }
  if ($("#rm-dlg") && !$("#rm-dlg").hidden){ if (e.key==="Escape") closeRemind(); return; }
  if ($("#tour") && !$("#tour").hidden){ if (e.key==="Escape") closeTour(); return; }
  if (e.key==="Escape" && $("#me-menu") && !$("#me-menu").hidden){ toggleMenu(false); return; }
  if (view && view.type==="cards"){
    if (e.target.tagName==="BUTTON" && e.target.dataset.act!=="flip" && (e.key===" "||e.key==="Enter")) return;
    if (e.key===" " || e.key==="Enter"){ e.preventDefault(); $(".flip")?.click(); }
    else if (e.key==="1") rateCard("hard"); else if (e.key==="2") rateCard("ok"); else if (e.key==="3") rateCard("easy");
    return;
  }
  if (!view || view.type!=="quiz") return;
  const it = view.items[view.i]; if (!it) return;
  if (e.key==="Enter"){
    if (e.target.tagName==="BUTTON") return;
    if (view.answered){ e.preventDefault(); view.i++; renderQuiz(); }
    else if (e.target.id==="ans"){ e.preventDefault(); answerText(); }
  } else if (/^[1-4]$/.test(e.key) && it.opts && e.target.id!=="ans") answerOpt(+e.key-1);
});

/* ---------- boot ---------- */
/* thông báo của admin + liên kết trang quản trị (bỏ qua nếu máy chủ chưa có các bảng này) */
let ANN = null;
async function loadExtras(){
  try{
    const { data } = await SB.from("site_settings").select("value").eq("key", "announcement").maybeSingle();
    ANN = data && data.value; showAnnouncement();
  }catch(e){}
  checkAdmin();
  loadReminder();
}
// hiện lối vào trang quản trị cho admin; nếu lần kiểm tra trước lỗi mạng thì thử lại khi mở menu
let IS_ADMIN = null;
async function checkAdmin(){
  if (IS_ADMIN !== null || !SB || !MY_ID) return;
  try{
    const { data, error } = await SB.rpc("is_admin");
    if (error) return;
    IS_ADMIN = !!data;
    $("#mm-admin").hidden = !IS_ADMIN;
  }catch(e){}
}
function showAnnouncement(){
  const el = $("#announce"); let gone = "";
  try{ gone = localStorage.getItem("vc-ann-hidden") || ""; }catch(e){}
  if (!ANN || !ANN.enabled || !String(ANN.text||"").trim() || gone === String(ANN.id)){ el.hidden = true; return; }
  el.className = "ann " + (["info","success","warning"].includes(ANN.tone) ? ANN.tone : "info");
  $("#announce-text").textContent = ANN.text; el.hidden = false;
}

async function main(){
  renderStats(); setSave("loading");
  let ok = false;
  try{ ok = await startSession(); }catch(e){ ok = false; panel.className = "panel"; panel.innerHTML = `<div class="empty"><h2>Không kết nối được máy chủ</h2><p>Kiểm tra mạng rồi tải lại trang.</p></div>`; }
  if (!ok) return;
  renderMe();
  try{
    const dlgP = fetch("data/dialogues.json").then(x => x.ok ? x.json() : null).catch(() => null);
    const r = await fetch("data/lessons.json"); if (!r.ok) throw new Error(r.status);
    buildIndex(await r.json());
    const dj = await dlgP; DLG = (dj && dj.dialogues) || {};
  }catch(e){ panel.className = "panel"; panel.innerHTML = `<div class="empty"><h2>Không tải được bài học</h2><p>Tải lại trang để thử lại.</p></div>`; return; }
  if (!LESSONS.some(l=>l.id===P.cur)) P.cur = LESSONS[0].id;
  checkBadges();   // trao bù (không thông báo) các huy hiệu đã đủ điều kiện từ trước
  rerender();
  maybeTour();
  loadExtras();
  setSave(online ? "cloud" : "retry");
  if (online){ if (P.t > 0) flush(); loadBoard(); }
  else if (P.t > 0) flush();
}
main();
