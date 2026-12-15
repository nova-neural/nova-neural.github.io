create table if not exists public.nova_telegram_links (
  telegram_user_id text primary key
    check (telegram_user_id ~ '^[0-9]{1,20}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  telegram_username text
    check (telegram_username is null or char_length(telegram_username) <= 64),
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.nova_telegram_link_codes (
  code_hash text primary key
    check (code_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists nova_telegram_link_codes_user_idx
  on public.nova_telegram_link_codes (user_id, created_at desc);

create unique index if not exists nova_telegram_one_active_code_per_user
  on public.nova_telegram_link_codes (user_id)
  where consumed_at is null;

create table if not exists public.nova_telegram_updates (
  update_id bigint primary key,
  processed_at timestamptz not null default now()
);

alter table public.nova_telegram_links enable row level security;
alter table public.nova_telegram_link_codes enable row level security;
alter table public.nova_telegram_updates enable row level security;

revoke all on table public.nova_telegram_links from anon, authenticated;
revoke all on table public.nova_telegram_link_codes from anon, authenticated;
revoke all on table public.nova_telegram_updates from anon, authenticated;
grant select, insert, update, delete on table public.nova_telegram_links to service_role;
grant select, insert, update, delete on table public.nova_telegram_link_codes to service_role;
grant select, insert, update, delete on table public.nova_telegram_updates to service_role;

create or replace function public.nova_consume_telegram_link_code(
  p_code_hash text,
  p_telegram_user_id text,
  p_telegram_username text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_code public.nova_telegram_link_codes%rowtype;
  v_username text;
begin
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
     or p_telegram_user_id is null or p_telegram_user_id !~ '^[0-9]{1,20}$' then
    return jsonb_build_object('success', false, 'error', 'invalid_code');
  end if;

  select * into v_code
  from public.nova_telegram_link_codes
  where code_hash = p_code_hash
  for update;

  if not found or v_code.consumed_at is not null or v_code.expires_at <= now() then
    return jsonb_build_object('success', false, 'error', 'expired_code');
  end if;

  if exists (
    select 1 from public.nova_telegram_links
    where user_id = v_code.user_id or telegram_user_id = p_telegram_user_id
  ) then
    return jsonb_build_object('success', false, 'error', 'already_linked');
  end if;

  v_username := nullif(left(coalesce(p_telegram_username, ''), 64), '');

  insert into public.nova_telegram_links (
    telegram_user_id, user_id, telegram_username, linked_at, updated_at
  ) values (
    p_telegram_user_id, v_code.user_id, v_username, now(), now()
  );

  update public.nova_telegram_link_codes
  set consumed_at = now()
  where code_hash = p_code_hash;

  return jsonb_build_object('success', true);
end;
$function$;

revoke all on function public.nova_consume_telegram_link_code(text, text, text)
  from public, anon, authenticated;
grant execute on function public.nova_consume_telegram_link_code(text, text, text)
  to service_role;
