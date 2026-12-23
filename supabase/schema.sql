-- CSO - Điểm trending Daily. Dán hết vào SQL Editor rồi bấm Run. Chạy lại nhiều lần không mất dữ liệu.
-- Trước khi chạy: tạo tài khoản Leader chính ở Authentication > Users (xem README, bước 2).

-- 1. Bảng
create table if not exists public.members(
  id uuid primary key references auth.users(id) on delete cascade,
  dom text not null unique check (dom ~ '^[a-z0-9][a-z0-9._-]{1,39}$'),
  role text not null default 'member' check (role in ('chinh','leader','member')),
  active boolean not null default true,
  must_change boolean not null default true,
  at timestamptz not null default now());
create unique index if not exists members_one_chinh on public.members(role) where role='chinh';

create table if not exists public.docs(
  path text primary key, coll text not null, v bigint not null, data jsonb not null);
create index if not exists docs_coll_date on public.docs(coll,(data->>'date'));

-- mỗi thay đổi báo một dòng nhỏ ở đây để các máy khác cập nhật ngay
create table if not exists public.pings(
  path text primary key, coll text not null, v bigint not null, op text not null, p jsonb);

-- tin bot đã gửi, để không gửi trùng
create table if not exists public.bot_sent(k text primary key, at timestamptz not null default now());
alter table public.bot_sent enable row level security;
revoke all on public.bot_sent from anon,authenticated;

-- 2. Hàm kiểm tra người đang dùng
create or replace function public.my_role() returns text language sql stable security definer set search_path='' as
$$ select role from public.members where id=(select auth.uid()) and active and not must_change $$;
create or replace function public.can_read(c text, p text) returns boolean language sql stable security definer set search_path='' as
$$ select case when public.my_role() is null then false
   when c='seen' or c like 'logs/%' then public.my_role() in ('chinh','leader') or split_part(p,'/',2)=(select auth.uid())::text
   else true end $$;

create or replace function public.jmerge(a jsonb, b jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare k text; x jsonb; r jsonb;
begin
  if jsonb_typeof(b)<>'object' then return b; end if;
  r:=case when jsonb_typeof(a)='object' then a else '{}'::jsonb end;
  for k,x in select * from jsonb_each(b) loop
    r:=jsonb_set(r,array[k],case when jsonb_typeof(x)='object' then public.jmerge(r->k,x) else x end,true);
  end loop;
  return r;
end $$;

-- 3. Quyền ghi. o: dữ liệu đang có, n: dữ liệu mới (null là xóa)
create or replace function public.check_write(p text, o jsonb, n jsonb) returns void language plpgsql stable security definer set search_path='' as $$
declare me text:=(select auth.uid())::text; r text:=public.my_role(); a text:=split_part(p,'/',1); i text:=split_part(p,'/',2);
  t jsonb; g text; x text; y text; ts boolean;
begin
  if r is null then raise exception 'no access' using errcode='42501'; end if;
  if a in ('seen','logs') then
    if i<>me or n is null or (a='seen' and p<>'seen/'||me) or (a='logs' and p !~ '^logs/[^/]+/d/[^/]+$') then raise exception 'own only' using errcode='42501'; end if;
  elsif p !~ '^(config|drafts|days|files|sheets)/[^/]+$' then raise exception 'bad path' using errcode='42501';
  elsif p='config/team' then
    if r<>'chinh' then raise exception 'chinh only' using errcode='42501'; end if;
  elsif a='config' and p<>'config/rules' then raise exception 'bad path' using errcode='42501';
  elsif a='days' then
    -- ngày test: chỉ leader bật tắt, đã confirm rồi thì không đổi được nữa
    ts:=r='chinh' and coalesce(o->>'test','')='true' and coalesce(n->>'test','')='true';
    if coalesce(n->>'test','false')<>coalesce(o->>'test','false') and (r='member' or coalesce(o->'cf','{}'::jsonb)<>'{}'::jsonb) then raise exception 'test flag' using errcode='42501'; end if;
    -- mỗi leader chỉ confirm được phần của mình
    select data into t from public.docs where path='config/team';
    foreach g in array array['core','ever'] loop
      if (n->'cf'->g) is distinct from (o->'cf'->g)
        and ((not ts and coalesce(t->>(case g when 'core' then 'lc' else 'le' end),'')<>me) or n->'cf'->g->>'by' is distinct from me)
      then raise exception 'not your confirm' using errcode='42501'; end if;
    end loop;
  elsif a='files' then
    x:=coalesce(o->>'xBy',''); y:=coalesce(n->>'xBy','');
    if n is null and x not in ('',me) then raise exception 'in use' using errcode='42501'; end if;
    if n is not null and x<>y then
      select data into t from public.docs where path='config/team';
      -- nhận file: chỉ nhận cho chính mình; file đã có người thì chỉ nhận tiếp khi Leader chính đã đổi phân quyền
      if y<>me or (x<>'' and not (me in (coalesce(t->>'x1',''),coalesce(t->>'x2','')) and x not in (coalesce(t->>'x1',''),coalesce(t->>'x2',''))))
      then raise exception 'claimed' using errcode='42501'; end if;
    end if;
  elsif a='sheets' then
    select data->>'xBy' into x from public.docs where path='files/'||i;
    if coalesce(x,'') not in ('',me) then raise exception 'read only' using errcode='42501'; end if;
  end if;
  if n is not null and (jsonb_typeof(n)<>'object' or length(n::text)>3000000) then raise exception 'too big' using errcode='22023'; end if;
end $$;

create or replace function public.write_doc(p text, op text, d jsonb) returns bigint language plpgsql security definer set search_path='' as $$
declare o jsonb; n jsonb; ver bigint; c text:=regexp_replace(p,'/[^/]+$','');
begin
  if public.my_role() is null then raise exception 'no access' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p,7));
  select data into o from public.docs where path=p;
  if op='up' and o is null then raise exception 'not found' using errcode='P0002'; end if;
  if op not in ('set','up','del') then raise exception 'bad op' using errcode='22023'; end if;
  n:=case op when 'set' then d when 'up' then public.jmerge(o,d) end;
  perform public.check_write(p,o,n);
  insert into public.pings as z(path,coll,v,op,p) values(p,c,1,op,case when op<>'del' and length(d::text)<20000 then d end)
    on conflict(path) do update set v=z.v+1,op=excluded.op,p=excluded.p returning z.v into ver;
  if n is null then delete from public.docs where path=p;
  else insert into public.docs(path,coll,v,data) values(p,c,ver,n) on conflict(path) do update set v=excluded.v,data=excluded.data; end if;
  return ver;
end $$;

-- xóa một ngày (chỉ leader), giữ bản dự phòng 30 ngày
create table if not exists public.trash(at timestamptz not null default now(), by_id uuid, path text not null, data jsonb not null);
alter table public.trash enable row level security;
revoke all on public.trash from anon,authenticated;
create or replace function public.wipe_day(d text) returns int language plpgsql security definer set search_path='' as $$
declare k record; c int:=0;
begin
  if coalesce(public.my_role(),'') not in ('chinh','leader') then raise exception 'leader only' using errcode='42501'; end if;
  if d is null or d !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad day' using errcode='22023'; end if;
  delete from public.trash where at<now()-interval '30 days';
  for k in select path,coll,data from public.docs where path in ('days/'||d,'files/'||d||'-soan','sheets/'||d||'-soan') or path ~ ('^drafts/'||d||'_[0-9]+$') order by path loop
    perform pg_advisory_xact_lock(hashtextextended(k.path,7));
    insert into public.trash(by_id,path,data) values((select auth.uid()),k.path,k.data);
    insert into public.pings as z(path,coll,v,op) values(k.path,k.coll,1,'del') on conflict(path) do update set v=z.v+1,op='del',p=null;
    delete from public.docs where path=k.path; c:=c+1;
  end loop;
  return c;
end $$;
revoke all on function public.wipe_day(text) from public,anon,authenticated;
grant execute on function public.wipe_day(text) to authenticated;

-- tự dọn: chỉ giữ nội dung, pptx, Excel của 3 tháng gần nhất. Chạy mỗi ngày lúc 03:00
create or replace function public.purge_old() returns int language plpgsql security definer set search_path='' as $$
declare k record; c int:=0; cut text:=to_char((now() at time zone 'Asia/Ho_Chi_Minh')::date-interval '3 months','YYYY-MM-DD');
begin
  delete from public.trash where at<now()-interval '30 days';
  for k in select path,coll,data from public.docs o where
      (coll='days' and split_part(path,'/',2)<cut) or (coll='drafts' and split_part(split_part(path,'/',2),'_',1)<cut)
      or (coll='files' and coalesce(data->>'date','') ~ '^\d{4}-' and data->>'date'<cut)
      or (coll='sheets' and exists(select 1 from public.docs f where f.path='files/'||split_part(o.path,'/',2) and coalesce(f.data->>'date','') ~ '^\d{4}-' and f.data->>'date'<cut))
      order by path loop
    perform pg_advisory_xact_lock(hashtextextended(k.path,7));
    insert into public.trash(path,data) values(k.path,k.data);
    insert into public.pings as z(path,coll,v,op) values(k.path,k.coll,1,'del') on conflict(path) do update set v=z.v+1,op='del',p=null;
    delete from public.docs where path=k.path; c:=c+1;
  end loop;
  return c;
end $$;
revoke all on function public.purge_old() from public,anon,authenticated;
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('cso-don-file','0 20 * * *','select public.purge_old()');
exception when others then raise notice 'Chưa bật được lịch tự dọn: %',sqlerrm; end $$;

create or replace function public.members_ping() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.pings as z(path,coll,v,op) values('people/all','people',1,'x') on conflict(path) do update set v=z.v+1;
  return null;
end $$;
drop trigger if exists members_ping on public.members;
create trigger members_ping after insert or update or delete on public.members for each statement execute function public.members_ping();

-- chuyển Leader chính: đổi 2 người cùng lúc, chỉ function members gọi được
create or replace function public.move_chinh(a uuid, b uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  update public.members set role='leader' where id=a and role='chinh';
  if not found then raise exception 'not chinh'; end if;
  update public.members set role='chinh' where id=b and active and not must_change and role='leader';
  if not found then raise exception 'bad target'; end if;
end $$;
revoke all on function public.move_chinh(uuid,uuid) from public,anon,authenticated;
grant execute on function public.move_chinh(uuid,uuid) to service_role;

-- 4. Khóa bảng: chỉ đọc theo quyền, ghi phải qua write_doc
alter table public.members enable row level security;
alter table public.docs enable row level security;
alter table public.pings enable row level security;
drop policy if exists r on public.members;
create policy r on public.members for select to authenticated using (id=(select auth.uid()) or (select public.my_role()) is not null);
drop policy if exists r on public.docs;
create policy r on public.docs for select to authenticated using (public.can_read(coll,path));
drop policy if exists r on public.pings;
create policy r on public.pings for select to authenticated using (public.can_read(coll,path));

revoke all on public.members,public.docs,public.pings from anon,authenticated;
grant usage on schema public to authenticated,service_role;
grant select on public.members,public.docs,public.pings to authenticated;
grant all on public.members,public.bot_sent to service_role;
grant select on public.docs to service_role;
revoke all on function public.write_doc(text,text,jsonb),public.check_write(text,jsonb,jsonb),public.my_role(),public.can_read(text,text),public.members_ping(),public.jmerge(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.write_doc(text,text,jsonb),public.my_role(),public.can_read(text,text) to authenticated;

-- 5. Cập nhật tức thì giữa các máy
do $$ begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='pings')
  then alter publication supabase_realtime add table public.pings; end if;
end $$;
drop policy if exists cso_read on realtime.messages;
create policy cso_read on realtime.messages for select to authenticated using ((select realtime.topic())='cso' and (select public.my_role()) is not null);
drop policy if exists cso_send on realtime.messages;
create policy cso_send on realtime.messages for insert to authenticated with check ((select realtime.topic())='cso' and extension='presence' and (select public.my_role()) is not null);

-- 6. Leader chính (đổi lanlmh nếu dùng domain khác)
insert into public.members(id,dom,role,must_change)
  select id,split_part(email,'@',1),'chinh',false from auth.users where email='lanlmh@cso.local' and not exists(select 1 from public.members where role='chinh')
  on conflict(id) do nothing;
select case when exists(select 1 from public.members where role='chinh') then 'XONG: đã có Leader chính'
  else 'CHƯA XONG: chưa thấy tài khoản lanlmh@cso.local, làm bước 2 rồi Run lại' end as ket_qua;
