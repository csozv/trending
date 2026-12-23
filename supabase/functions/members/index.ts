// Thành viên: thêm người, cấp lại mật khẩu, khóa, đổi vai trò, đổi mật khẩu.
// Chạy trên Supabase, tên function phải là: members
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const secret = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* dùng key cũ bên dưới */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const opt = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const mail = (d: string) => d + "@cso.local";
const DOM = /^[a-z0-9][a-z0-9._-]{1,39}$/;

// cso-xxxx-xxxx, bỏ các ký tự dễ nhầm: 0 o 1 l i
function newPass() {
  const A = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  while (s.length < 8) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) s += A[b % 31];
  }
  return `cso-${s.slice(0, 4)}-${s.slice(4)}`;
}

class Say extends Error {}
const must = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };

async function run(req: Request) {
  const db = createClient(url, secret, opt);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: u } = await db.auth.getUser(token);
  if (!u?.user) throw new Say("Phiên đã hết hạn. Sign in lại.");
  const me = must(await db.from("members").select("*").eq("id", u.user.id).maybeSingle()) as any;
  if (!me?.active) throw new Say("Không có quyền truy cập.");
  const q = await req.json();

  const right = async (password: string) => {
    const { error } = await createClient(url, secret, opt).auth.signInWithPassword({ email: mail(me.dom), password });
    if (!error) return true;
    if ((error as any).code === "invalid_credentials") return false;
    throw error;
  };

  // đổi mật khẩu của chính mình
  if (q.act === "pass") {
    const next = String(q.next ?? "");
    if (next.length < 12) throw new Say("Mật khẩu cần ít nhất 12 ký tự.");
    if (new TextEncoder().encode(next).length > 72) throw new Say("Mật khẩu quá dài.");
    if (next.toLowerCase().includes(me.dom)) throw new Say("Mật khẩu không được chứa domain.");
    if (me.must_change) {
      if (await right(next)) throw new Say("Mật khẩu mới phải khác mật khẩu được cấp.");
    } else {
      if (!(await right(String(q.cur ?? "")))) throw new Say("Mật khẩu hiện tại chưa đúng.");
      if (q.cur === next) throw new Say("Mật khẩu mới phải khác mật khẩu cũ.");
    }
    must(await db.auth.admin.updateUserById(me.id, { password: next }));
    must(await db.from("members").update({ must_change: false }).eq("id", me.id));
    return { ok: true };
  }

  // từ đây chỉ Leader chính
  if (me.role !== "chinh" || me.must_change) throw new Say("Chỉ Leader chính được dùng.");

  if (q.act === "add") {
    const role = q.role === "leader" ? "leader" : "member";
    const doms = [...new Set((q.doms as string[] ?? []).map((d) => String(d).trim().toLowerCase().replace(/@.*$/, "")))].filter(Boolean);
    if (!doms.length || doms.length > 30) throw new Say("Nhập từ 1 đến 30 domain.");
    const out = [];
    for (const dom of doms) {
      if (!DOM.test(dom)) { out.push({ dom, err: "Domain chưa đúng" }); continue; }
      const old = must(await db.from("members").select("id").eq("dom", dom).maybeSingle());
      if (old) { out.push({ dom, err: "Đã có" }); continue; }
      const pass = newPass();
      const c = await db.auth.admin.createUser({ email: mail(dom), password: pass, email_confirm: true });
      if (c.error || !c.data.user) { console.error(c.error); out.push({ dom, err: "Chưa tạo được" }); continue; }
      const id = c.data.user.id;
      const m = await db.from("members").insert({ id, dom, role });
      if (m.error) { console.error(m.error); await db.auth.admin.deleteUser(id); out.push({ dom, err: "Chưa tạo được" }); continue; }
      out.push({ dom, pass });
    }
    return { out };
  }

  const t = must(await db.from("members").select("*").eq("id", String(q.id)).maybeSingle()) as any;
  if (!t) throw new Say("Không tìm thấy người này.");
  if (t.role === "chinh") throw new Say("Không đổi được Leader chính ở đây.");

  if (q.act === "chinh") {
    if (t.role !== "leader" || !t.active || t.must_change) throw new Say("Chỉ chuyển được cho Leader đang dùng.");
    if (!(await right(String(q.cur ?? "")))) throw new Say("Mật khẩu chưa đúng.");
    must(await db.rpc("move_chinh", { a: me.id, b: t.id }));
    return { ok: true };
  }
  if (q.act === "reset") {
    const pass = newPass();
    must(await db.from("members").update({ must_change: true }).eq("id", t.id));
    must(await db.auth.admin.updateUserById(t.id, { password: pass }));
    return { out: [{ dom: t.dom, pass }] };
  }
  if (q.act === "lock") {
    must(await db.from("members").update({ active: !q.on }).eq("id", t.id));
    must(await db.auth.admin.updateUserById(t.id, { ban_duration: q.on ? "876000h" : "none" }));
    return { ok: true };
  }
  if (q.act === "role") {
    must(await db.from("members").update({ role: q.role === "leader" ? "leader" : "member" }).eq("id", t.id));
    return { ok: true };
  }
  throw new Say("Không rõ thao tác.");
}

Deno.serve(async (req: Request) => {
  const h = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  try {
    return new Response(JSON.stringify(await run(req)), { headers: h });
  } catch (e) {
    if (!(e instanceof Say)) console.error(e);
    return new Response(JSON.stringify({ error: e instanceof Say ? e.message : "Chưa làm được, thử lại sau ít phút." }), { headers: h });
  }
});
