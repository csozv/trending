/* Nối trang với Supabase: đăng nhập, lưu dữ liệu, cập nhật tức thì, ai đang online. */
(() => {
const $ = i => document.getElementById(i), C = window.CSO_CONFIG || {}, MAIL = d => d + '@cso.local';
const deep = (a, b) => { for (const k in b) if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) deep(a[k] = a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? a[k] : {}, b[k]); else a[k] = b[k]; return a };
const err = t => { $('le1').textContent = t; $('le1').hidden = !t };
const wait = (b, t) => { const o = [...b.childNodes], s = document.createElement('span'); s.className = 'sp'; b.disabled = true; b.classList.add('bs'); b.replaceChildren(s, t); return () => { b.disabled = false; b.classList.remove('bs'); b.replaceChildren(...o) } };
const load = () => { $('lf').hidden = $('pf').hidden = true; if ($('ldg')) $('ldg').hidden = false; $('lgn').hidden = false };
const show = k => { if ($('ldg')) $('ldg').hidden = true; for (const x of ['lf', 'pf']) $(x).hidden = x !== k; $('lgn').hidden = false; $(k === 'lf' ? 'ld' : 'pn1').focus() };
for (const b of document.querySelectorAll('#lgn .eye')) b.onclick = () => { const i = b.previousElementSibling, on = i.type === 'password'; i.type = on ? 'text' : 'password'; b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', on ? 'Ẩn mật khẩu' : 'Hiện mật khẩu') };
$('fg').onclick = () => err('Nhắn Leader chính để được cấp lại mật khẩu.');

if (!/^https?:\/\//.test(C.url || '') || !C.key || /^sb_secret_/.test(C.key)) { show('lf'); $('lf').querySelector('.pri').disabled = true; err(/^sb_secret_/.test(C.key || '') ? 'Sai loại key trong config.js. Dùng key sb_publishable_.' : 'Chưa điền config.js.'); window.CLOUD = new Promise(() => {}); return }

const sb = supabase.createClient(C.url, C.key, { auth: { storageKey: 'cso-trending', detectSessionInUrl: false } });
const net = e => e?.code === '42501' || e?.code === 'P0002' || e?.code === '22023' ? { code: 'invalid_argument', e } : e?.code === '25006' || e?.code === '53100' ? { code: 'quota_exceeded', e } : { code: 'unavailable', e };
async function act(body, fn = 'members') {
  const { data, error } = await sb.functions.invoke(fn, { body });
  if (error) { console.error(error); throw Error(error.context?.status === 404 ? 'Chưa tạo function ' + fn + '.' : error.context?.status === 401 ? 'Function ' + fn + ' chưa tắt Verify JWT.' : 'Chưa kết nối được, thử lại.') }
  if (data?.error) throw Error(data.error); return data }

/* ----- đăng nhập ----- */
const mine = async id => { const { data, error } = await sb.from('members').select('*').eq('id', id).maybeSingle(); if (error) throw net(error); return data };
/* mỗi ngày đăng nhập lại một lần; ngày mới tính từ 20:00 giờ Việt Nam */
const vnd = t => new Date(t + 396e5).toISOString().slice(0, 10);
const inAt = s => { try { const p = JSON.parse(atob(s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))), t = (p.amr || []).filter(a => a?.timestamp && a.method !== 'token_refresh').map(a => a.timestamp * 1000); if (t.length) return Math.max(...t) } catch { } return Date.parse(s.user?.last_sign_in_at) || Date.now() };
let done, me; window.CLOUD = new Promise(r => done = r);
async function gate(fresh) {
  const { data: { session } } = await sb.auth.getSession(); if (!session) return show('lf');
  if (!fresh && vnd(inAt(session)) < vnd(Date.now())) { load(); await sb.auth.signOut({ scope: 'local' }).catch(() => {}); return show('lf') }
  load(); let m; try { m = await mine(session.user.id) } catch (e) { console.error(e); show('lf'); return err('Chưa kết nối được. Tải lại trang để thử lại.') }
  if (!m?.active) { await sb.auth.signOut({ scope: 'local' }); show('lf'); return err('Không có quyền truy cập.') }
  me = m; if (m.must_change) return show('pf');
  err(''); done(open()) }
$('lf').onsubmit = async e => {
  e.preventDefault(); err(''); const b = $('lf').querySelector('.pri'), d = $('ld').value.trim().toLowerCase().replace(/@.*$/, '');
  const end = wait(b, 'Đang vào…'), { error } = await sb.auth.signInWithPassword({ email: MAIL(d), password: $('lp1').value }); end();
  if (error) return err(error.code === 'invalid_credentials' || error.code === 'validation_failed' ? 'Domain hoặc mật khẩu chưa đúng.' : error.code === 'user_banned' ? 'Tài khoản đang bị khóa. Nhắn Leader chính.' : error.status === 429 ? 'Thử quá nhiều lần. Đợi vài phút rồi thử lại.' : 'Chưa kết nối được, thử lại.');
  $('lp1').value = ''; gate(true) };
async function setPass(next, cur) { await act({ act: 'pass', next, cur }); const { error } = await sb.auth.signInWithPassword({ email: MAIL(me.dom), password: next }); if (error) location.reload() }
$('pf').onsubmit = async e => {
  e.preventDefault(); err(''); const a = $('pn1').value, b = $('pf').querySelector('.pri');
  if (a.length < 12) return err('Mật khẩu cần ít nhất 12 ký tự.'); if (a !== $('pn2').value) return err('Hai lần nhập chưa giống nhau.');
  const end = wait(b, 'Đang lưu…'); try { await setPass(a); gate(true) } catch (x) { err(x.message) } end() };
let leaving = false; const bye = () => { if (!leaving) { leaving = true; location.reload() } };
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && me && !leaving) setTimeout(bye) });

/* ----- dữ liệu ----- */
function open() {
  const SUB = new Set(), snap = (p, r) => ({ id: p.split('/').pop(), exists: !!r?.d, data: () => r?.d, metadata: { fromCache: false } });
  const one = async p => { const { data, error } = await sb.from('docs').select('v,data').eq('path', p).maybeSingle(); if (error) throw net(error); return data ? { v: data.v, d: data.data } : null };
  const pass = (s, d) => s.w.every(([f, o, v]) => o === '==' ? d?.[f] === v : o === '>=' ? d?.[f] >= v : false);
  const emit = s => { if (s.off || !s.ok) return; if (s.path) s.f(snap(s.path, s.m.get(s.path))); else s.f({ docs: [...s.m].filter(([, r]) => r.d).map(([p, r]) => snap(p, r)), metadata: { fromCache: false } }) };
  async function pull(s) {
    if (s.busy) { s.again = true; return } s.busy = true; clearTimeout(s.t);
    try { do { s.again = false; const m = new Map;
      if (s.path) { const r = await one(s.path); if (r) m.set(s.path, r) }
      else for (let i = 0; ; i += 500) { let q = sb.from('docs').select('path,v,data').eq('coll', s.coll).order('path').range(i, i + 499); for (const [f, o, v] of s.w) q = q[o === '==' ? 'eq' : 'gte']('data->>' + f, v);
        const { data, error } = await q; if (error) throw net(error); for (const r of data) m.set(r.path, { v: r.v, d: r.data }); if (data.length < 500) break }
      s.m = m } while (s.again);
      s.busy = false; s.ok = true; s.n = 0; emit(s) }
    catch (e) { s.busy = false; if (!s.ok && !s.n) s.bad?.(e); s.n = (s.n || 0) + 1; if (!s.off) s.t = setTimeout(pull, Math.min(30000, 2000 * s.n), s) } }
  /* k: {path,coll,v,op,p}. Đúng thứ tự thì ghép luôn, lệch thì đọc lại */
  async function apply(k) { await Promise.all([...SUB].filter(s => s.path ? s.path === k.path : s.coll === k.coll).map(async s => {
    if (s.busy) { s.again = true; return } const r = s.m.get(k.path); if (r && r.v >= k.v) return;
    let n; if (k.op === 'del') n = { v: k.v }; else if (k.op === 'set' && k.p) n = { v: k.v, d: structuredClone(k.p) }; else if (k.op === 'up' && k.p && r?.d && r.v === k.v - 1) n = { v: k.v, d: deep(structuredClone(r.d), k.p) };
    else { try { const z = await one(k.path); n = z || { v: k.v } } catch { return pull(s) } const q = s.m.get(k.path); if (q && q.v > n.v) return }
    if (n.d && !s.path && !pass(s, n.d)) { if (!r?.d) return; n = { v: n.v } }
    s.m.set(k.path, n); emit(s) })) }
  async function write(p, op, d) {
    let r; try { r = await sb.rpc('write_doc', { p, op, d: d ?? null }) } catch (e) { throw net(e) }
    if (r.error) { if (r.error.code === '42501') me0(); throw net(r.error) }
    await apply({ path: p, coll: p.replace(/\/[^/]+$/, ''), v: r.data, op, p: d }) }
  const sub = s => { s.m = new Map; SUB.add(s); pull(s); return () => { s.off = true; clearTimeout(s.t); SUB.delete(s) } };
  const nop = async () => {};
  const doc = p => p.startsWith('people/') ? { set: nop, update: nop } : { get: async () => snap(p, await one(p)), set: d => write(p, 'set', d), update: d => write(p, 'up', d), delete: () => write(p, 'del'), onSnapshot: (f, bad) => sub({ path: p, w: [], f, bad }) };
  const col = (c, w = []) => ({ where: (...x) => col(c, [...w, x]), onSnapshot: (f, bad) => c === 'people' ? ppl(f, bad) : sub({ coll: c, w, f, bad }) });
  /* thành viên */
  let pf, pbad; const ppl = (f, bad) => { pf = f; pbad = bad; people(); return () => pf = null };
  async function people() { const { data, error } = await sb.from('members').select('*').order('dom'); if (error) { pbad?.(net(error)); return setTimeout(people, 5000) }
    const m = data.find(x => x.id === me.id); if (!m || !m.active || m.must_change || m.role !== me.role) return bye();
    pf?.({ docs: data.map(x => ({ id: x.id, exists: true, data: () => ({ dom: x.dom, at: Date.parse(x.at), ld: x.role !== 'member', role: x.role, off: !x.active, mc: x.must_change }) })), metadata: { fromCache: false } }) }
  const me0 = async () => { try { const m = await mine(me.id); if (!m?.active || m.must_change || m.role !== me.role) bye() } catch { } };

  /* tức thì và online */
  let P = {}, pcb, up = false, was = false; const key = Math.random().toString(36).slice(2);
  const ch = sb.channel('cso', { config: { private: true, presence: { key } } });
  const all = () => { for (const s of SUB) pull(s); people() }, tell = () => up && ch.track({ by: me.id, ...P }).catch(() => {});
  ch.on('postgres_changes', { event: '*', schema: 'public', table: 'pings' }, x => { const k = x.new; if (k?.path) k.coll === 'people' ? people() : apply(k) })
    .on('presence', { event: 'sync' }, () => pcb?.({ peers: Object.values(ch.presenceState()).map(a => a[a.length - 1]).map(({ by, f, g, r }) => ({ by, kind: 'viewer', presence: { f, g, r } })) }));
  sb.realtime.setAuth().catch(() => {}).then(() => ch.subscribe(st => { up = st === 'SUBSCRIBED'; if (up) { tell(); if (was) all(); was = true } }));
  setInterval(() => { if (!up && !document.hidden) all() }, 20000);
  setInterval(() => { if (!document.hidden) me0() }, 60000);
  /* đang mở qua giờ đổi ngày: nhập xong mới về trang đăng nhập */
  const D0 = vnd(Date.now()), day = () => { if (leaving || vnd(Date.now()) <= D0 || window.CSO_BUSY?.()) return; leaving = true; document.activeElement?.blur?.(); setTimeout(() => location.reload(), 2000) };
  setInterval(day, 20000); document.addEventListener('visibilitychange', () => { if (!document.hidden) day() });
  addEventListener('online', all);

  return { db: { doc, collection: c => col(c) }, me: { id: me.id, name: me.dom, dom: me.dom, role: me.role },
    room: { presence: async o => { P = { ...P, ...o }; tell() }, onPeers: f => { pcb = f } }, setPass, bot: q => act(q, 'bot'), market: day => act({ day }, 'market'),
    wipe: async d => { const { error } = await sb.rpc('wipe_day', { d }); if (error) throw net(error); all() },
    act: async b => { const r = await act(b); await people(); return r },
    async out() { leaving = true; await Promise.race([sb.auth.signOut({ scope: 'local' }).catch(() => {}), new Promise(r => setTimeout(r, 3000))]); location.reload() } } }
gate();
})();
