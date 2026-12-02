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

-- =====================================================================
-- 6) GIỮ CHÂN NGƯỜI HỌC: bảng xếp hạng tuần, huy hiệu, nhắc học qua email
-- =====================================================================

-- Bảng xếp hạng tuần: số từ / bài học được từ thứ Hai (week_start = số ngày của thứ Hai đó), và số huy hiệu
alter table public.board add column if not exists week_start   integer not null default 0;
alter table public.board add column if not exists week_learned integer not null default 0;
alter table public.board add column if not exists week_lessons integer not null default 0;
alter table public.board add column if not exists badges       integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'board_week_learned_range') then
    alter table public.board add constraint board_week_learned_range check (week_learned between 0 and 10000);
    alter table public.board add constraint board_week_lessons_range check (week_lessons between 0 and 1000);
    alter table public.board add constraint board_badges_range check (badges between 0 and 200);
  end if;
end $$;

-- Cài đặt nhắc học của từng người (chỉ chủ tài khoản đọc và sửa được)
create table if not exists public.reminders (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email_on   boolean not null default false,
  hour       integer not null default 20 check (hour between 0 and 23),
  tz         text not null default 'Asia/Ho_Chi_Minh' check (char_length(tz) <= 64),
  token      uuid not null default gen_random_uuid(),
  last_sent  date,
  updated_at timestamptz not null default now()
);
alter table public.reminders enable row level security;
drop policy if exists "reminders: owner can read" on public.reminders;
create policy "reminders: owner can read" on public.reminders for select to authenticated using (auth.uid() = user_id);
drop policy if exists "reminders: owner can insert" on public.reminders;
create policy "reminders: owner can insert" on public.reminders for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "reminders: owner can update" on public.reminders;
create policy "reminders: owner can update" on public.reminders for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.reminders from anon, authenticated;
grant select on public.reminders to authenticated;
grant insert (user_id, email_on, hour, tz) on public.reminders to authenticated;
grant update (email_on, hour, tz, updated_at) on public.reminders to authenticated;

-- Múi giờ không hợp lệ thì dùng giờ Việt Nam (tránh làm hỏng lượt gửi của mọi người)
create or replace function public.reminders_check_tz()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from pg_timezone_names where name = new.tz) then new.tz := 'Asia/Ho_Chi_Minh'; end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists reminders_tz on public.reminders;
create trigger reminders_tz before insert or update on public.reminders
  for each row execute function public.reminders_check_tz();

-- Hủy nhận email nhắc học bằng link trong email (không cần đăng nhập)
create or replace function public.reminder_unsubscribe(tok uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.reminders set email_on = false where token = tok;
  return found;
end;
$$;
revoke all on function public.reminder_unsubscribe(uuid) from public;
grant execute on function public.reminder_unsubscribe(uuid) to anon, authenticated;

-- Cấu hình gửi email nhắc học (chỉ chủ trang sửa trong SQL Editor; người dùng không đọc được)
create table if not exists public.reminder_config (
  id         integer primary key default 1 check (id = 1),
  site_url   text not null,
  from_email text not null,
  from_name  text not null default 'Vocabulary Challenge'
);
alter table public.reminder_config enable row level security;
revoke all on public.reminder_config from anon, authenticated;

create or replace function public.html_escape(s text)
returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(s, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;');
$$;

-- Gửi email nhắc học. Chạy mỗi giờ (xem supabase/HUONG-DAN-NHAC-HOC.md).
-- Chỉ gửi cho người đã bật nhắc, đúng giờ họ chọn, mỗi ngày tối đa 1 email, và chỉ khi hôm đó họ CHƯA học.
-- Thử ngay cho một tài khoản: select public.send_daily_reminders((select id from auth.users where email = '...'));
create or replace function public.send_daily_reminders(test_user uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  cfg record; api_key text; r record; sent integer := 0;
  d_local date; dnum integer; last_day integer; due integer; streak integer;
  site text; unsub text; subj text; body text; dname text;
begin
  select * into cfg from public.reminder_config where id = 1;
  if not found then raise notice 'Chưa có cấu hình trong reminder_config'; return 0; end if;
  select ds.decrypted_secret into api_key from vault.decrypted_secrets ds where ds.name = 'resend_api_key' limit 1;
  if api_key is null then raise notice 'Chưa lưu khóa Resend trong Vault (tên: resend_api_key)'; return 0; end if;
  site := rtrim(cfg.site_url, '/');

  for r in
    select m.user_id, m.tz, m.token, u.email, p.display_name, pr.data
    from public.reminders m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    left join public.progress pr on pr.user_id = m.user_id
    where (test_user is not null and m.user_id = test_user)
       or (test_user is null and m.email_on
           and u.email_confirmed_at is not null
           and (u.banned_until is null or u.banned_until < now())
           and extract(hour from now() at time zone m.tz) = m.hour
           and (m.last_sent is null or m.last_sent < (now() at time zone m.tz)::date))
  loop
    begin
      d_local := (now() at time zone r.tz)::date;
      dnum := d_local - date '1970-01-01';
      last_day := coalesce((r.data -> 'streak' ->> 'last')::integer, 0);
      if test_user is null and last_day = dnum then continue; end if;   -- hôm nay đã học: không làm phiền
      select count(*) into due from jsonb_each(coalesce(r.data -> 'srs', '{}'::jsonb)) e
        where jsonb_typeof(e.value) = 'array' and (e.value ->> 1)::integer <= dnum;
      streak := case when last_day > 0 and dnum - last_day <= 2 then coalesce((r.data -> 'streak' ->> 'n')::integer, 0) else 0 end;
      dname := public.html_escape(coalesce(nullif(r.display_name, ''), 'bạn'));
      unsub := site || '/login.html?unsub=' || r.token;
      subj := case when due > 0 then format('Hôm nay có %s từ đang chờ bạn ôn', due)
                   when streak > 0 then format('Giữ chuỗi %s ngày học của bạn nhé!', streak)
                   else 'Đến giờ học 10 từ mới rồi!' end;
      body := format($html$<!doctype html><html lang="vi"><body style="margin:0;background:#EEF7F0;font-family:Arial,Helvetica,sans-serif;color:#1B2B3A">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:500px;background:#fff;border:1px solid #DCE8E0;border-radius:18px">
<tr><td style="padding:24px 26px 6px"><div style="font-size:20px;font-weight:900;color:#17804F">Vocabulary Challenge</div><div style="width:56px;height:4px;background:#FFC21A;border-radius:2px;margin-top:6px"></div></td></tr>
<tr><td style="padding:14px 26px 0;font-size:15px;line-height:1.6">
<p style="margin:0 0 10px">Chào %s,</p>
<p style="margin:0 0 10px">%s</p>
%s
</td></tr>
<tr><td align="center" style="padding:18px 26px 8px"><a href="%s/index.html" style="display:inline-block;background:#1E8E57;color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:13px 26px;border-radius:12px">%s</a></td></tr>
<tr><td style="padding:12px 26px 22px;font-size:12px;line-height:1.6;color:#7A8A96">Bạn nhận email này vì đã bật nhắc học hằng ngày. <a href="%s" style="color:#17804F">Tắt email nhắc học</a> hoặc đổi giờ nhắc trong mục Nhắc học trên trang web.</td></tr>
</table></td></tr></table></body></html>$html$,
        dname,
        case when due > 0 then format('Hôm nay có <b>%s từ</b> đang đến hạn ôn, chỉ mất khoảng <b>%s phút</b>. Ôn đúng lúc này là cách để nhớ lâu nhất.', due, greatest(2, round(due * 0.4)::integer))
             else 'Hôm nay bạn chưa học. Dành khoảng 15 phút cho 10 từ mới nhé, mỗi ngày một chút là đủ.' end,
        case when streak > 0 then format('<p style="margin:0 0 10px;background:#FFF6E5;border-radius:10px;padding:8px 12px">🔥 Bạn đang có chuỗi <b>%s ngày</b> liên tiếp. Học hôm nay để giữ chuỗi nhé!</p>', streak) else '' end,
        site,
        case when due > 0 then 'Ôn ngay' else 'Học ngay' end,
        unsub);
      perform net.http_post(
        url := 'https://api.resend.com/emails',
        headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
        body := jsonb_build_object(
          'from', format('%s <%s>', cfg.from_name, cfg.from_email),
          'to', jsonb_build_array(r.email),
          'subject', subj,
          'html', body,
          'headers', jsonb_build_object('List-Unsubscribe', '<' || unsub || '>')));
      update public.reminders set last_sent = d_local where user_id = r.user_id;
      sent := sent + 1;
    exception when others then
      raise warning 'Không gửi được nhắc học cho %: %', r.user_id, sqlerrm;
    end;
  end loop;
  return sent;
end;
$$;
revoke all on function public.send_daily_reminders(uuid) from public, anon, authenticated;
