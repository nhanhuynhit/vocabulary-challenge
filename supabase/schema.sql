-- Vocabulary Challenge: cơ sở dữ liệu trên Supabase
-- Cách dùng: Supabase → SQL Editor → New query → dán toàn bộ file này → Run.
-- Chạy lại nhiều lần vẫn an toàn.

-- 1) Hồ sơ người học: tên hiển thị và ảnh đại diện (ai đăng nhập cũng xem được, chỉ chủ sửa được)
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  avatar_url   text,
  created_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop policy if exists "profiles: signed-in users can read" on public.profiles;
create policy "profiles: signed-in users can read" on public.profiles
  for select to authenticated using (true);

drop policy if exists "profiles: owner can insert" on public.profiles;
create policy "profiles: owner can insert" on public.profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists "profiles: owner can update" on public.profiles;
create policy "profiles: owner can update" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- Mã giới thiệu: TÊN-XXXXXXXX. TÊN là tên gọi (chữ cuối của tên hiển thị) viết hoa không dấu,
-- ví dụ "Chí Nhân" → NHAN-AB12CD34. 8 ký tự sau ngẫu nhiên, không dùng 0 O 1 I L cho dễ đọc.
-- Mã giữ nguyên khi người dùng đổi tên, để link mời đã gửi vẫn dùng được.
alter table public.profiles add column if not exists ref_code text;
alter table public.profiles add column if not exists referred_by uuid references auth.users(id) on delete set null;
create unique index if not exists profiles_ref_code_key on public.profiles (ref_code);
create index if not exists profiles_referred_by_idx on public.profiles (referred_by);

-- "Chí Nhân" → "NHAN"; tên không có chữ cái nào → "USER"
create or replace function public.ref_prefix(name text)
returns text language plpgsql immutable set search_path = public as $$
declare
  s text;
  parts text[];
begin
  s := normalize(coalesce(name, ''), NFD);                 -- tách dấu khỏi chữ: "â" → "a" + dấu
  s := regexp_replace(s, '[\u0300-\u036f]', '', 'g');      -- bỏ các dấu
  s := upper(translate(s, 'Đđ', 'Dd'));                     -- "đ" không tách dấu được nên đổi riêng
  s := trim(regexp_replace(s, '[^A-Z]+', ' ', 'g'));        -- chỉ giữ chữ cái A-Z
  if s = '' then return 'USER'; end if;
  parts := string_to_array(s, ' ');
  return left(parts[array_length(parts, 1)], 10);           -- chữ cuối = tên gọi, tối đa 10 ký tự
end;
$$;

drop function if exists public.gen_ref_code();
create or replace function public.gen_ref_code(name text)
returns text language plpgsql volatile set search_path = public as $$
declare
  chars constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    code := public.ref_prefix(name) || '-';
    for i in 1..8 loop
      code := code || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where ref_code = code);
  end loop;
  return code;
end;
$$;

create or replace function public.profiles_set_ref_code()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.ref_code is null then new.ref_code := public.gen_ref_code(new.display_name); end if;
  return new;
end;
$$;

drop trigger if exists profiles_ref_code on public.profiles;
create trigger profiles_ref_code
  before insert on public.profiles
  for each row execute function public.profiles_set_ref_code();

-- Cấp mã cho tài khoản chưa có mã, và đổi các mã kiểu cũ TEN-XXXXXXXX sang mã theo tên
update public.profiles set ref_code = public.gen_ref_code(display_name)
 where ref_code is null
    or (ref_code like 'TEN-%' and public.ref_prefix(display_name) <> 'TEN');

-- Trang đăng ký dùng hàm này để kiểm tra mã người giới thiệu có tồn tại không
create or replace function public.ref_code_exists(code text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where ref_code = upper(trim(code)));
$$;
revoke all on function public.ref_code_exists(text) from public;
grant execute on function public.ref_code_exists(text) to anon, authenticated;

-- Tự tạo hồ sơ khi có người đăng ký (lấy tên từ form đăng ký hoặc từ Google, và ghi nhận người giới thiệu nếu có)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  referrer uuid;
begin
  select id into referrer from public.profiles
   where ref_code = upper(trim(coalesce(new.raw_user_meta_data->>'ref_code', '')))
   limit 1;
  insert into public.profiles (id, display_name, avatar_url, referred_by)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data->>'full_name', ''),
                  nullif(new.raw_user_meta_data->>'name', ''),
                  split_part(new.email, '@', 1)), 40),
    new.raw_user_meta_data->>'avatar_url',
    referrer
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Người dùng tự xóa tài khoản: xóa trong auth.users, các bảng profiles, progress, board
-- tự xóa theo (on delete cascade). Hàm chỉ xóa được đúng tài khoản đang đăng nhập.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from auth.users where id = uid;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- 2) Tiến độ học: riêng tư, chỉ chủ tài khoản đọc và ghi
create table if not exists public.progress (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.progress enable row level security;

drop policy if exists "progress: owner can read" on public.progress;
create policy "progress: owner can read" on public.progress
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "progress: owner can insert" on public.progress;
create policy "progress: owner can insert" on public.progress
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "progress: owner can update" on public.progress;
create policy "progress: owner can update" on public.progress
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 3) Bảng xếp hạng: chỉ các con số tổng; ai đăng nhập cũng xem được, mỗi người chỉ ghi dòng của mình
create table if not exists public.board (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  learned     integer not null default 0 check (learned between 0 and 10000),
  strong      integer not null default 0 check (strong between 0 and 10000),
  lessons     integer not null default 0 check (lessons between 0 and 1000),
  streak_n    integer not null default 0 check (streak_n between 0 and 10000),
  streak_last integer not null default 0,
  updated_at  timestamptz not null default now()
);
alter table public.board enable row level security;

drop policy if exists "board: signed-in users can read" on public.board;
create policy "board: signed-in users can read" on public.board
  for select to authenticated using (true);

drop policy if exists "board: owner can insert" on public.board;
create policy "board: owner can insert" on public.board
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "board: owner can update" on public.board;
create policy "board: owner can update" on public.board
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists board_learned_idx on public.board (learned desc);

-- Cập nhật bảng xếp hạng theo thời gian thực
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'board') then
    alter publication supabase_realtime add table public.board;
  end if;
end $$;

-- 4) Cấp quyền truy cập bảng cho người dùng đã đăng nhập.
--    Một số dự án Supabase mới không tự cấp quyền này, khiến việc ghi bị từ chối (lỗi 42501).
grant usage on schema public to anon, authenticated;
grant select on public.profiles to authenticated;
-- Người dùng chỉ được sửa tên và ảnh; mã giới thiệu và người giới thiệu do máy chủ quản lý.
revoke insert, update on public.profiles from authenticated;
grant insert (id, display_name, avatar_url) on public.profiles to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;
grant select, insert, update on public.progress to authenticated;
grant select, insert, update on public.board    to authenticated;

-- =====================================================================
-- 5) QUẢN TRỊ
--    Cấp quyền admin đầu tiên (chạy trong SQL Editor, đổi email):
--      insert into public.admins (user_id)
--      select id from auth.users where email = 'email-cua-ban@example.com'
--      on conflict do nothing;
--    Các admin sau có thể được cấp ngay trên trang Quản trị.
-- =====================================================================

-- Danh sách admin: không ai đọc/ghi trực tiếp được, chỉ qua các hàm bên dưới
create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

-- Cài đặt chung của trang (thông báo cho người học...). Ai đăng nhập cũng đọc được.
create table if not exists public.site_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.site_settings enable row level security;
drop policy if exists "site_settings: signed-in users can read" on public.site_settings;
create policy "site_settings: signed-in users can read" on public.site_settings
  for select to authenticated using (true);
revoke all on public.site_settings from anon, authenticated;
grant select on public.site_settings to authenticated;

-- Nhật ký thao tác của admin
create table if not exists public.admin_log (
  id           bigserial primary key,
  admin_id     uuid references auth.users(id) on delete set null,
  admin_email  text,
  action       text not null,
  target_id    uuid,
  target_email text,
  detail       jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
create index if not exists admin_log_created_idx on public.admin_log (created_at desc);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.admins where user_id = auth.uid()) then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.admin_log_add(p_action text, p_target uuid, p_detail jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.admin_log (admin_id, admin_email, action, target_id, target_email, detail)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), p_action, p_target,
          (select email from auth.users where id = p_target), coalesce(p_detail, '{}'::jsonb));
end;
$$;

-- Số liệu tổng quan
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.assert_admin();
  select jsonb_build_object(
    'users_total',   (select count(*) from auth.users),
    'users_new_7d',  (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'users_new_30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'active_today',  (select count(*) from public.board where updated_at > date_trunc('day', now())),
    'active_7d',     (select count(*) from public.board where updated_at > now() - interval '7 days'),
    'unconfirmed',   (select count(*) from auth.users where email_confirmed_at is null),
    'banned',        (select count(*) from auth.users where banned_until is not null and banned_until > now()),
    'admins',        (select count(*) from public.admins),
    'words_total',   (select coalesce(sum(learned), 0) from public.board),
    'lessons_total', (select coalesce(sum(lessons), 0) from public.board),
    'top_referrers', coalesce((
        select jsonb_agg(t) from (
          select r.display_name as name, r.ref_code, count(*) as n
          from public.profiles p join public.profiles r on r.id = p.referred_by
          group by r.id, r.display_name, r.ref_code
          order by count(*) desc, r.display_name limit 5) t), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- Danh sách người dùng: tìm theo email, tên hoặc mã giới thiệu; có phân trang
create or replace function public.admin_list_users(q text default '', lim int default 25, off int default 0)
returns table (
  id uuid, email text, display_name text, avatar_url text,
  created_at timestamptz, last_sign_in_at timestamptz, email_confirmed_at timestamptz, banned_until timestamptz,
  is_admin boolean, ref_code text, referred_by_name text, referrals bigint,
  learned int, strong int, lessons int, streak_n int, last_active timestamptz, total bigint
) language plpgsql stable security definer set search_path = public as $$
declare s text := lower(trim(coalesce(q, '')));
begin
  perform public.assert_admin();
  return query
  with f as (
    select u.id, u.email::text as email, p.display_name, p.avatar_url, u.created_at, u.last_sign_in_at,
           u.email_confirmed_at, u.banned_until, p.ref_code, p.referred_by
    from auth.users u left join public.profiles p on p.id = u.id
    where s = '' or strpos(lower(u.email), s) > 0 or strpos(lower(coalesce(p.display_name, '')), s) > 0
       or strpos(lower(coalesce(p.ref_code, '')), s) > 0
  )
  select f.id, f.email, f.display_name, f.avatar_url, f.created_at, f.last_sign_in_at, f.email_confirmed_at, f.banned_until,
         exists (select 1 from public.admins a where a.user_id = f.id),
         f.ref_code,
         (select r.display_name from public.profiles r where r.id = f.referred_by),
         (select count(*) from public.profiles c where c.referred_by = f.id),
         b.learned, b.strong, b.lessons, b.streak_n, b.updated_at,
         count(*) over ()
  from f left join public.board b on b.user_id = f.id
  order by f.created_at desc
  limit greatest(1, least(coalesce(lim, 25), 100)) offset greatest(0, coalesce(off, 0));
end;
$$;

-- Xác nhận email thủ công
create or replace function public.admin_confirm_email(target uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = target;
  perform public.admin_log_add('confirm_email', target);
end;
$$;

-- Khóa / mở khóa tài khoản (người bị khóa không đăng nhập được)
create or replace function public.admin_set_banned(target uuid, banned boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if target = auth.uid() then raise exception 'Bạn không thể tự khóa tài khoản của mình.'; end if;
  if banned and exists (select 1 from public.admins where user_id = target) then
    raise exception 'Hãy gỡ quyền admin của người này trước khi khóa.';
  end if;
  update auth.users set banned_until = case when banned then now() + interval '100 years' else null end where id = target;
  perform public.admin_log_add(case when banned then 'ban' else 'unban' end, target);
end;
$$;

-- Đổi tên hiển thị (ví dụ tên thô tục, mạo danh)
create or replace function public.admin_set_name(target uuid, new_name text)
returns void language plpgsql security definer set search_path = public as $$
declare old text; nm text := left(trim(coalesce(new_name, '')), 40);
begin
  perform public.assert_admin();
  if nm = '' then raise exception 'Tên không được để trống.'; end if;
  select display_name into old from public.profiles where id = target;
  update public.profiles set display_name = nm where id = target;
  perform public.admin_log_add('rename', target, jsonb_build_object('from', old, 'to', nm));
end;
$$;

-- Đưa điểm xếp hạng về 0 (khi nghi gian lận). Điểm sẽ được tính lại từ tiến độ học thật ở lần học sau.
create or replace function public.admin_reset_stats(target uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  update public.board set learned = 0, strong = 0, lessons = 0, streak_n = 0, streak_last = 0, updated_at = now()
   where user_id = target;
  perform public.admin_log_add('reset_stats', target);
end;
$$;

-- Cấp / gỡ quyền admin
create or replace function public.admin_set_admin(target uuid, make boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if not make and target = auth.uid() then raise exception 'Bạn không thể tự gỡ quyền admin của mình.'; end if;
  if make then
    if exists (select 1 from auth.users where id = target and banned_until > now()) then
      raise exception 'Không thể cấp quyền admin cho tài khoản đang bị khóa.';
    end if;
    insert into public.admins (user_id) values (target) on conflict do nothing;
  else
    delete from public.admins where user_id = target;
  end if;
  perform public.admin_log_add(case when make then 'grant_admin' else 'revoke_admin' end, target);
end;
$$;

-- Xóa tài khoản người dùng (kèm toàn bộ dữ liệu)
create or replace function public.admin_delete_user(target uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if target = auth.uid() then raise exception 'Muốn xóa tài khoản của chính bạn, hãy dùng mục Xóa tài khoản trong menu.'; end if;
  if exists (select 1 from public.admins where user_id = target) then
    raise exception 'Hãy gỡ quyền admin của người này trước khi xóa.';
  end if;
  perform public.admin_log_add('delete_user', target,
    jsonb_build_object('name', (select display_name from public.profiles where id = target)));
  delete from auth.users where id = target;
end;
$$;

-- Thông báo hiện trên trang học cho mọi người
create or replace function public.admin_set_announcement(msg text, enabled boolean, tone text default 'info')
returns void language plpgsql security definer set search_path = public as $$
declare m text := left(trim(coalesce(msg, '')), 500);
begin
  perform public.assert_admin();
  if enabled and m = '' then raise exception 'Hãy nhập nội dung thông báo.'; end if;
  insert into public.site_settings (key, value, updated_at, updated_by)
  values ('announcement',
          jsonb_build_object('text', m, 'enabled', coalesce(enabled, false),
                             'tone', case when tone in ('info', 'success', 'warning') then tone else 'info' end,
                             'id', floor(extract(epoch from now()))::bigint),
          now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  perform public.admin_log_add('announcement', null, jsonb_build_object('enabled', enabled, 'text', m));
end;
$$;

-- Nhật ký gần đây
create or replace function public.admin_recent_log(lim int default 50)
returns setof public.admin_log language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query select * from public.admin_log order by created_at desc limit greatest(1, least(coalesce(lim, 50), 200));
end;
$$;

-- Chỉ người đã đăng nhập mới gọi được các hàm; bên trong mỗi hàm lại kiểm tra quyền admin
do $$
declare f text;
begin
  foreach f in array array[
    'is_admin()', 'admin_stats()', 'admin_list_users(text, int, int)', 'admin_confirm_email(uuid)',
    'admin_set_banned(uuid, boolean)', 'admin_set_name(uuid, text)', 'admin_reset_stats(uuid)',
    'admin_set_admin(uuid, boolean)', 'admin_delete_user(uuid)', 'admin_set_announcement(text, boolean, text)',
    'admin_recent_log(int)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- các hàm nội bộ: không ai gọi trực tiếp được
  execute 'revoke all on function public.assert_admin() from public, anon, authenticated';
  execute 'revoke all on function public.admin_log_add(text, uuid, jsonb) from public, anon, authenticated';
end $$;
