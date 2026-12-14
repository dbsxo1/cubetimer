-- cubetimer 기록 동기화용 테이블
-- Supabase 대시보드 → SQL Editor 에 전부 붙여 넣고 Run 을 누르세요. (여러 번 실행해도 안전)
-- 기존 게시판 테이블은 건드리지 않습니다.

create table if not exists public.cubetimer_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,                 -- { v, sessions: [{id, name, solves: [{t,p,s,d}]}], current }
  rev bigint not null default 1,       -- 기기끼리 동시에 고치는 걸 감지하는 번호
  updated_at timestamptz not null default now()
);

alter table public.cubetimer_data enable row level security;

-- 권한: 로그인한 사용자만 (실제로는 아래 규칙대로 본인 것만). 로그인 안 한 사람은 접근 불가.
revoke all on public.cubetimer_data from anon;
grant select, insert, update, delete on public.cubetimer_data to authenticated;

-- 본인 기록만 읽고/쓰고/지울 수 있음
drop policy if exists "cubetimer_select_own" on public.cubetimer_data;
create policy "cubetimer_select_own" on public.cubetimer_data
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "cubetimer_insert_own" on public.cubetimer_data;
create policy "cubetimer_insert_own" on public.cubetimer_data
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "cubetimer_update_own" on public.cubetimer_data;
create policy "cubetimer_update_own" on public.cubetimer_data
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "cubetimer_delete_own" on public.cubetimer_data;
create policy "cubetimer_delete_own" on public.cubetimer_data
  for delete to authenticated using (user_id = (select auth.uid()));

-- =========================================================
-- 공개 프로필 · 친구 · 순위
-- 테이블은 직접 못 읽고, 아래 함수들로만 접근 (공개 범위를 함수가 지킴)
-- =========================================================

create table if not exists public.cuber_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null,
  friend_code text not null unique,
  avatar text not null default '',
  account_public boolean not null default false,          -- 검색에 나오는지
  record_visibility text not null default 'friends',      -- public | friends | private
  total int not null default 0,
  single int, ao5 int, ao12 int, ao100 int,                -- PB (ms, DNF/없음은 null)
  main int, main_kind text,                                -- 대표 평균 (최근 ao100 또는 ao12)
  last_active timestamptz,
  created_at timestamptz not null default now(),
  constraint cuber_nick_len check (char_length(nickname) between 2 and 12 and nickname !~ '[[:cntrl:]]' and nickname = btrim(nickname)),
  constraint cuber_avatar_len check (char_length(avatar) <= 8),
  constraint cuber_vis check (record_visibility in ('public', 'friends', 'private')),
  constraint cuber_private_account check (account_public or record_visibility <> 'public'),  -- 비공개 계정은 기록 공개 불가
  constraint cuber_main_kind check (main_kind is null or main_kind in ('ao100', 'ao12')),
  constraint cuber_times check (                                   -- 3초 미만·1시간 초과 기록은 받지 않음
    coalesce(single, 3000) between 3000 and 3600000 and coalesce(ao5, 3000) between 3000 and 3600000 and
    coalesce(ao12, 3000) between 3000 and 3600000 and coalesce(ao100, 3000) between 3000 and 3600000 and
    coalesce(main, 3000) between 3000 and 3600000 and total >= 0)
);
-- 하이라이트 (1.9.0): 프로필에 올린 기록 최대 3개. 기록 공개 범위를 따름
alter table public.cuber_profiles add column if not exists showcase jsonb not null default '[]'::jsonb;
alter table public.cuber_profiles drop constraint if exists cuber_showcase_size;
alter table public.cuber_profiles add constraint cuber_showcase_size
  check (jsonb_typeof(showcase) = 'array' and jsonb_array_length(showcase) <= 3 and pg_column_size(showcase) < 4000);

create index if not exists cuber_profiles_single on public.cuber_profiles (single) where single is not null;
create index if not exists cuber_profiles_ao100 on public.cuber_profiles (ao100) where ao100 is not null;

create table if not exists public.cuber_friendships (
  requester uuid not null references public.cuber_profiles (user_id) on delete cascade,
  addressee uuid not null references public.cuber_profiles (user_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
create index if not exists cuber_friendships_addressee on public.cuber_friendships (addressee);

alter table public.cuber_profiles enable row level security;
alter table public.cuber_friendships enable row level security;
revoke all on public.cuber_profiles, public.cuber_friendships from anon, authenticated;

-- ---------- 내부 도우미 ----------
create or replace function public.cuber_new_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   -- 헷갈리는 글자(0 O 1 I L) 뺌
  b bytea; c text;
begin
  loop
    b := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    c := '';
    for i in 0..5 loop c := c || substr(abc, 1 + (get_byte(b, i) % 31), 1); end loop;
    exit when not exists (select 1 from public.cuber_profiles where friend_code = c);
  end loop;
  return c;
end $$;

create or replace function public.cuber_relation(a uuid, b uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when a = b then 'self'
    when exists (select 1 from public.cuber_friendships f where f.status = 'accepted'
                 and ((f.requester = a and f.addressee = b) or (f.requester = b and f.addressee = a))) then 'friend'
    when exists (select 1 from public.cuber_friendships f where f.status = 'pending' and f.requester = a and f.addressee = b) then 'outgoing'
    when exists (select 1 from public.cuber_friendships f where f.status = 'pending' and f.requester = b and f.addressee = a) then 'incoming'
    else 'none' end
$$;

-- 보는 사람(viewer)에게 보여줄 카드. 기록은 공개 범위가 허락할 때만.
create or replace function public.cuber_card(p public.cuber_profiles, viewer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare rel text := public.cuber_relation(viewer, p.user_id);
begin
  return jsonb_build_object(
    'nickname', p.nickname, 'code', p.friend_code, 'avatar', p.avatar,
    'account_public', p.account_public, 'record_visibility', p.record_visibility, 'relation', rel,
    'stats', case when rel = 'self' or p.record_visibility = 'public' or (p.record_visibility = 'friends' and rel = 'friend')
      then jsonb_build_object('total', p.total, 'single', p.single, 'ao5', p.ao5, 'ao12', p.ao12, 'ao100', p.ao100,
                              'main', p.main, 'main_kind', p.main_kind, 'last_active', p.last_active)
      else null end,
    'showcase', case when rel = 'self' or p.record_visibility = 'public' or (p.record_visibility = 'friends' and rel = 'friend')
      then p.showcase else null end);
end $$;

-- ---------- 내 프로필 ----------
create or replace function public.cuber_me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.cuber_card(p, auth.uid()) from public.cuber_profiles p where p.user_id = auth.uid()
$$;

create or replace function public.cuber_save_profile(p_nickname text, p_avatar text, p_account_public boolean, p_record_visibility text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); nick text := btrim(coalesce(p_nickname, ''));
begin
  if me is null then raise exception 'not_logged_in'; end if;
  if char_length(nick) not between 2 and 12 then raise exception 'nickname_length'; end if;
  if not coalesce(p_account_public, false) and p_record_visibility = 'public' then raise exception 'private_account_public_records'; end if;
  insert into public.cuber_profiles (user_id, nickname, friend_code, avatar, account_public, record_visibility)
  values (me, nick, public.cuber_new_code(), coalesce(p_avatar, ''), coalesce(p_account_public, false), coalesce(p_record_visibility, 'friends'))
  on conflict (user_id) do update set nickname = excluded.nickname, avatar = excluded.avatar,
    account_public = excluded.account_public, record_visibility = excluded.record_visibility;
  return public.cuber_me();
end $$;

-- 앱이 기록 요약을 올림 (3초 미만 기록은 앱에서 빼고 계산)
create or replace function public.cuber_save_stats(p jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.cuber_profiles set
    total = greatest(coalesce((p ->> 'total')::int, 0), 0),
    single = (p ->> 'single')::int, ao5 = (p ->> 'ao5')::int, ao12 = (p ->> 'ao12')::int, ao100 = (p ->> 'ao100')::int,
    main = (p ->> 'main')::int, main_kind = nullif(p ->> 'main_kind', ''), last_active = now()
  where user_id = auth.uid();
end $$;

-- ---------- 찾기 ----------
-- 친구 코드(예: K7Q2X9 / #K7Q2X9)면 코드로, 아니면 공개 계정 닉네임에서 찾음
create or replace function public.cuber_search(q text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); s text := btrim(coalesce(q, '')); code text;
begin
  if me is null or char_length(s) not between 1 and 20 then return '[]'::jsonb; end if;
  code := upper(ltrim(s, '#'));
  if code ~ '^[A-Z0-9]{6}$' and exists (select 1 from public.cuber_profiles where friend_code = code) then
    return (select jsonb_agg(public.cuber_card(p, me)) from public.cuber_profiles p where p.friend_code = code);
  end if;
  s := replace(replace(replace(s, '\', '\\'), '%', '\%'), '_', '\_');
  return coalesce((select jsonb_agg(c) from (
    select public.cuber_card(p, me) c from public.cuber_profiles p
    where p.account_public and p.nickname ilike '%' || s || '%'
    order by (lower(p.nickname) = lower(btrim(q))) desc, p.last_active desc nulls last limit 20) t), '[]'::jsonb);
end $$;

-- ---------- 순위 ----------
-- kind: single | ao100,  scope: all(기록 공개만) | friends(나 + 기록을 친구에게 보여주는 친구)
create or replace function public.cuber_ranking(kind text, scope text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or kind not in ('single', 'ao100') or scope not in ('all', 'friends') then return '{"rows":[]}'::jsonb; end if;
  return (with pool as (
      select p.*, case when kind = 'single' then p.single else p.ao100 end v from public.cuber_profiles p
      where case when scope = 'all' then p.record_visibility = 'public'
                 else p.user_id = me or (p.record_visibility in ('public', 'friends') and public.cuber_relation(me, p.user_id) = 'friend') end),
    ranked as (select pool.*, rank() over (order by v) rk from pool where v is not null)
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', rk, 'value', v, 'me', user_id = me,
                 'nickname', nickname, 'code', friend_code, 'avatar', avatar) order by rk, nickname)
               from ranked where rk <= 100), '[]'::jsonb),
      'me', (select jsonb_build_object('rank', rk, 'value', v) from ranked where user_id = me),
      'count', (select count(*) from ranked)));
end $$;

-- ---------- 친구 ----------
create or replace function public.cuber_friends()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'friends', coalesce((select jsonb_agg(public.cuber_card(p, auth.uid()) order by p.nickname) from public.cuber_profiles p
      where exists (select 1 from public.cuber_friendships f where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p.user_id) or (f.addressee = auth.uid() and f.requester = p.user_id)))), '[]'::jsonb),
    'incoming', coalesce((select jsonb_agg(public.cuber_card(p, auth.uid()) order by f.created_at desc) from public.cuber_friendships f
      join public.cuber_profiles p on p.user_id = f.requester where f.addressee = auth.uid() and f.status = 'pending'), '[]'::jsonb),
    'outgoing', coalesce((select jsonb_agg(public.cuber_card(p, auth.uid()) order by f.created_at desc) from public.cuber_friendships f
      join public.cuber_profiles p on p.user_id = f.addressee where f.requester = auth.uid() and f.status = 'pending'), '[]'::jsonb))
$$;

-- 결과: sent | accepted(상대가 이미 요청해서 바로 친구) | pending | already | self | not_found | no_profile | too_many
create or replace function public.cuber_friend_request(p_code text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid; rel text;
begin
  if not exists (select 1 from public.cuber_profiles where user_id = me) then return 'no_profile'; end if;
  select user_id into target from public.cuber_profiles where friend_code = upper(ltrim(btrim(coalesce(p_code, '')), '#'));
  if target is null then return 'not_found'; end if;
  rel := public.cuber_relation(me, target);
  if rel = 'self' then return 'self'; end if;
  if rel = 'friend' then return 'already'; end if;
  if rel = 'outgoing' then return 'pending'; end if;
  if rel = 'incoming' then
    update public.cuber_friendships set status = 'accepted' where requester = target and addressee = me;
    return 'accepted';
  end if;
  if (select count(*) from public.cuber_friendships where requester = me and status = 'pending') >= 50 then return 'too_many'; end if;
  insert into public.cuber_friendships (requester, addressee) values (me, target) on conflict do nothing;
  return 'sent';
end $$;

create or replace function public.cuber_friend_respond(p_code text, p_accept boolean)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  select user_id into target from public.cuber_profiles where friend_code = upper(ltrim(btrim(coalesce(p_code, '')), '#'));
  if target is null then return 'not_found'; end if;
  if p_accept then
    update public.cuber_friendships set status = 'accepted' where requester = target and addressee = me and status = 'pending';
  else
    delete from public.cuber_friendships where requester = target and addressee = me and status = 'pending';
  end if;
  return case when found then (case when p_accept then 'accepted' else 'declined' end) else 'not_found' end;
end $$;

-- 친구 삭제 / 보낸 요청 취소
create or replace function public.cuber_friend_remove(p_code text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  select user_id into target from public.cuber_profiles where friend_code = upper(ltrim(btrim(coalesce(p_code, '')), '#'));
  if target is null then return 'not_found'; end if;
  delete from public.cuber_friendships
  where (requester = me and addressee = target) or (requester = target and addressee = me and status = 'accepted');
  return 'removed';
end $$;

-- ---------- 하이라이트 저장 (1.9.0) ----------
-- p: [{ t, p, s, c, d, h?, sp? }] 최대 3개. 받은 값에서 필요한 것만 다시 만들어 저장
create or replace function public.cuber_save_showcase(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); res jsonb := '[]'::jsonb; x jsonb; t int; pen int; sp jsonb;
begin
  if me is null then raise exception 'not_logged_in'; end if;
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 3 then raise exception 'showcase_invalid'; end if;
  for x in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x -> 't') is distinct from 'number' then raise exception 'showcase_invalid'; end if;
    t := (x ->> 't')::numeric::int; pen := coalesce((x ->> 'p')::numeric::int, 0);
    if t <= 0 or t > 3600000 or pen not in (0, 2, -1) then raise exception 'showcase_invalid'; end if;
    sp := x -> 'sp';
    if not (jsonb_typeof(sp) = 'array' and jsonb_array_length(sp) = 3
            and (select bool_and(jsonb_typeof(v) = 'number') from jsonb_array_elements(sp) v)) then sp := null;
    else sp := (select jsonb_agg(round((v #>> '{}')::numeric)::int) from jsonb_array_elements(sp) v);
    end if;
    res := res || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      't', t, 'p', pen,
      's', left(coalesce(x ->> 's', ''), 200),
      'c', left(regexp_replace(coalesce(x ->> 'c', ''), '[[:cntrl:]]+', ' ', 'g'), 200),
      'd', case when jsonb_typeof(x -> 'd') = 'number' then (x ->> 'd')::numeric::bigint end,
      'h', case when (x ->> 'h') = '1' then 1 end,
      'sp', sp)));
  end loop;
  update public.cuber_profiles set showcase = res where user_id = me;
  if not found then raise exception 'no_profile'; end if;
  return public.cuber_me();
end $$;
revoke execute on function public.cuber_save_showcase(jsonb) from public, anon;
grant execute on function public.cuber_save_showcase(jsonb) to authenticated;

-- 함수 실행 권한: 로그인한 사용자만, 내부 도우미는 아무도 직접 못 부름
revoke execute on function public.cuber_new_code(), public.cuber_relation(uuid, uuid),
  public.cuber_card(public.cuber_profiles, uuid) from public, anon, authenticated;
revoke execute on function public.cuber_me(), public.cuber_save_profile(text, text, boolean, text), public.cuber_save_stats(jsonb),
  public.cuber_search(text), public.cuber_ranking(text, text), public.cuber_friends(), public.cuber_friend_request(text),
  public.cuber_friend_respond(text, boolean), public.cuber_friend_remove(text) from public, anon;
grant execute on function public.cuber_me(), public.cuber_save_profile(text, text, boolean, text), public.cuber_save_stats(jsonb),
  public.cuber_search(text), public.cuber_ranking(text, text), public.cuber_friends(), public.cuber_friend_request(text),
  public.cuber_friend_respond(text, boolean), public.cuber_friend_remove(text) to authenticated;
