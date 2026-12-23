// Bot báo tin vào nhóm Lark. Tên function phải là: bot
// Secrets cần có: LARK_TRENDING, LARK_LEADER (webhook), LARK_TRENDING_KEY, LARK_LEADER_KEY (mã ký), TOOL_LINK
// Không bắt buộc: LARK_IDS = {"hahnn":"ou_xxx"} để bot @ đúng người
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const secret = (() => {
  try {
    const k = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}");
    if (k.default) return k.default as string;
  } catch { /* dùng key cũ bên dưới */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
})();
const HOOK = /^https:\/\/open\.(larksuite\.com|feishu\.cn)\/open-apis\/bot\/v2\/hook\//;
const BR = ["Seasonal Campaign", "News", "Sports", "Lifestyle", "ENT", "PNS Package"];
const LG: Record<string, [string, number[], string]> = { core: ["Core content", [1, 4, 5], "lc"], ever: ["Evergreen", [2, 3], "le"] };

class Say extends Error {}
const must = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
const clean = (s: unknown) => String(s ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();

async function post(to: "TRENDING" | "LEADER", text: string) {
  const url = env("LARK_" + to), key = env(`LARK_${to}_KEY`), n = to === "TRENDING" ? "Nhóm Trending" : "Nhóm Leader";
  if (!HOOK.test(url)) throw new Say(`Chưa có webhook đúng cho ${n}.`);
  const body: Record<string, unknown> = { msg_type: "text", content: { text } };
  if (key) {
    const t = String(Math.floor(Date.now() / 1000));
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(t + "\n" + key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    body.timestamp = t;
    body.sign = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", k, new Uint8Array(0)))));
  }
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.code ?? j.StatusCode) !== 0) { console.error(n, r.status, j.code, j.msg); throw new Say(`${n} chưa nhận tin: ${clean(j.msg) || r.status}`); }
}

async function run(req: Request) {
  const db = createClient(env("SUPABASE_URL"), secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data: u } = await db.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
  if (!u?.user) throw new Say("Phiên đã hết hạn. Sign in lại.");
  const P = must(await db.from("members").select("id,dom,role,active,must_change")) as any[];
  const me = P.find((p) => p.id === u.user!.id);
  if (!me?.active || me.must_change) throw new Say("Không có quyền truy cập.");
  const q = await req.json(), link = env("TOOL_LINK");
  const line = (st: string, ...x: string[]) => `[${st}] ${x.join(" | ")}`;
  const dom = (id: string) => P.find((p) => p.id === id)?.dom ?? "None";
  let ids: Record<string, string> = {};
  try { ids = JSON.parse(env("LARK_IDS") || "{}"); } catch { console.error("LARK_IDS sai định dạng"); }
  const at = (...a: string[]) => [...new Set(a.filter(Boolean))].map(dom).map((d) => /^ou_\w+$/.test(ids[d] ?? "") ? `<at user_id="${ids[d]}">${d}</at>` : "@" + d).join(" ") || "Everyone";

  if (q.ev === "test") {
    if (me.role !== "chinh") throw new Say("Chỉ Leader chính được dùng.");
    await post("TRENDING", line("TEST", "Nhóm Trending", me.dom, "OK"));
    await post("LEADER", line("TEST", "Nhóm Leader", me.dom, "OK"));
    return { ok: true };
  }

  // nội dung tin luôn lấy từ dữ liệu đã lưu, không tin nội dung trình duyệt gửi lên
  const day = String(q.day);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Say("Ngày chưa đúng.");
  const paths = ["config/team", "days/" + day, "files/" + day + "-soan", ...BR.map((_, b) => `drafts/${day}_${b}`)];
  const D = Object.fromEntries((must(await db.from("docs").select("path,v,data").in("path", paths)) as any[]).map((r) => [r.path, r]));
  const T = D["config/team"]?.data ?? {}, Y = D["days/" + day], d = Y?.data ?? {}, F = D["files/" + day + "-soan"];
  const dr = (b: number) => D[`drafts/${day}_${b}`], vn = day.slice(8) + "/" + day.slice(5, 7);
  const need = BR.map((_, b) => b).filter((b) => b > 0 || dr(0)?.data.by), ok = need.filter((b) => dr(b)?.data.st === "ok");
  const gv = (g: string) => [...(dr(0)?.data.by && (T.sc || "core") === g ? [0] : []), ...LG[g][1]].map((b) => b + ":" + (dr(b)?.data.ea || 0)).join();
  const cf = (g: string) => !!d.cf?.[g] && d.cf[g].v === gv(g), n = Object.keys(LG).filter(cf).length;
  const hahnn = P.find((p) => p.dom === "hahnn" && p.active)?.id ?? "";

  const send = async (k: string, to: "TRENDING" | "LEADER", text: string) => {
    k = day + ":" + k; // mỗi việc chỉ báo 1 lần
    const r = await db.from("bot_sent").insert({ k });
    if (r.error) { if ((r.error as any).code === "23505") return; throw r.error; }
    try { await post(to, text + (link ? "\n" + link : "")); } catch (e) { await db.from("bot_sent").delete().eq("k", k); throw e; }
  };

  const b = Number(q.b);
  if (q.ev === "done" && dr(b)?.data.st === "ok") {
    await send(`done:${b}:${dr(b).v}`, "TRENDING", line("DONE", BR[b], dom(dr(b).data.by), `${ok.length}/${need.length}`));
    if (ok.length === need.length) await send("all:" + need.map((x) => dr(x).v).join(), "TRENDING", line("TỔNG HỢP", vn, at(T.rv || hahnn), `${ok.length}/${need.length}`));
  } else if (q.ev === "wait" && d.xAt && !d.hold && n < 2) {
    const w = Object.keys(LG).filter((g) => !cf(g));
    await send("wait:" + d.xAt, "LEADER", line("CHỜ DUYỆT", w.length === 1 ? LG[w[0]][0] : vn, at(...w.map((g) => T[LG[g][2]])), n + "/2"));
  } else if (q.ev === "ok" && LG[q.g] && cf(q.g)) {
    await send(`ok:${q.g}:${d.cf[q.g].at}`, "LEADER", line("CONFIRM", LG[q.g][0], dom(d.cf[q.g].by), n + "/2"));
  } else if (q.ev === "fb" && dr(b)?.data.st === "back" && dr(b).data.fb) {
    await send(`fb:${b}:${dr(b).v}`, "TRENDING", line("FEEDBACK", BR[b], at(dr(b).data.by), clean(dr(b).data.back).slice(0, 300)));
  } else if (q.ev === "xl" && F && !F.data.xBy) {
    await send("xl:" + F.data.at, "TRENDING", line("ĐIỀN EXCEL", vn, at(...(T.x1 || T.x2 ? [T.x1, T.x2] : [hahnn])), F.data.n + " tin"));
  }
  return { ok: true };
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
    return new Response(JSON.stringify({ error: e instanceof Say ? e.message : "Bot chưa gửi được tin." }), { headers: h });
  }
});
