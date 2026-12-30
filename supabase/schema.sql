create table if not exists invites (
  id bigint generated always as identity primary key,
  parent_id bigint references invites(id),
  name text not null,
  last_name text,
  email text not null,
  phone text,
  status text not null default 'invited' check (status in ('invited','applied','confirmed','revoked')),
  level int not null default 1,
  quota int not null default 3,
  child_quota int not null default 3,
  access text not null default 'standard' check (access in ('standard','vip','vvip')),
  child_access text not null default 'standard' check (child_access in ('standard','vip','vvip')),
  token_hash text not null unique,
  applied_at timestamptz,
  release_at timestamptz,
  release_email_id text,
  payment_required boolean not null default false,
  descendants_payment_required boolean not null default false,
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text unique,
  payment_amount int,
  payment_currency text,
  paid_at timestamptz,
  token_ciphertext text,
  created_at timestamptz not null default now()
);
alter table invites add column if not exists last_name text;
alter table invites add column if not exists child_quota int not null default 3;
alter table invites add column if not exists access text not null default 'standard';
alter table invites add column if not exists child_access text not null default 'standard';
alter table invites add column if not exists applied_at timestamptz;
alter table invites add column if not exists release_at timestamptz;
alter table invites add column if not exists release_email_id text;
alter table invites add column if not exists payment_required boolean not null default false;
alter table invites add column if not exists descendants_payment_required boolean not null default false;
alter table invites add column if not exists stripe_checkout_session_id text;
alter table invites add column if not exists stripe_payment_intent_id text;
alter table invites add column if not exists payment_amount int;
alter table invites add column if not exists payment_currency text;
alter table invites add column if not exists paid_at timestamptz;
alter table invites add column if not exists token_ciphertext text;
create unique index if not exists invites_checkout_session on invites (stripe_checkout_session_id) where stripe_checkout_session_id is not null;
create unique index if not exists invites_payment_intent on invites (stripe_payment_intent_id) where stripe_payment_intent_id is not null;
do $$
declare c name;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    where rel.relname = 'invites' and con.contype = 'c' and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table invites drop constraint %I', c);
  end loop;
end $$;
alter table invites add constraint invites_status_check check (status in ('invited','applied','confirmed','revoked'));
do $$ begin
  alter table invites add constraint invites_access_check check (access in ('standard','vip','vvip'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table invites add constraint invites_child_access_check check (child_access in ('standard','vip','vvip'));
exception when duplicate_object then null; end $$;

create unique index if not exists invites_email_active on invites (lower(email)) where status <> 'revoked';
create index if not exists invites_parent on invites (parent_id);

-- no policies = nobody can read or write from the browser. only the server (service key) can.
alter table invites enable row level security;

-- one person, plus the guests they can still add, plus the guests those open places can add.
create or replace function reserved_places()
returns int language sql stable as $$
  with kids as (
    select parent_id, count(*)::int as n
    from invites
    where status <> 'revoked' and parent_id is not null
    group by parent_id
  )
  select coalesce(sum(
    1
    + case when i.level < 3 then greatest(i.quota - coalesce(k.n, 0), 0) else 0 end
    + case when i.level < 2 then greatest(i.quota - coalesce(k.n, 0), 0) * greatest(i.child_quota, 0) else 0 end
  ), 0)::int
  from invites i
  left join kids k on k.parent_id = i.id
  where i.status <> 'revoked';
$$;

create or replace function add_guests(p_token_hash text, p_guests jsonb)
returns setof invites language plpgsql as $$
declare me invites; used int; n int;
begin
  perform pg_advisory_xact_lock(1400);
  if clock_timestamp() >= timestamptz '2026-12-30 23:00:00 Europe/London' then
    raise exception 'guest invitations closed at 23:00 on 30 December.';
  end if;
  select * into me from invites where token_hash = p_token_hash and status <> 'revoked' for update;
  if not found then raise exception 'this link is not valid or has been cancelled.'; end if;
  if me.status <> 'confirmed' then raise exception 'confirm your details first.'; end if;
  if me.level >= 3 then raise exception 'you can''t add guests.'; end if;
  n := jsonb_array_length(p_guests);
  select count(*) into used from invites where parent_id = me.id and status <> 'revoked';
  if used + n > me.quota then raise exception 'that is more guests than you have left.'; end if;
  if reserved_places() > 5000 then raise exception 'the guest list is full.'; end if;
  return query
    insert into invites (parent_id, name, email, level, quota, child_quota, access, child_access, payment_required, descendants_payment_required, token_hash)
    select me.id, g->>'name', lower(g->>'email'), me.level + 1, me.child_quota, 0, me.access, me.access,
      me.descendants_payment_required, me.descendants_payment_required, g->>'token_hash'
    from jsonb_array_elements(p_guests) g
    returning *;
end $$;

create or replace function seed_invites(p_rows jsonb)
returns setof invites language plpgsql as $$
declare incoming int;
begin
  perform pg_advisory_xact_lock(1400);
  if clock_timestamp() >= timestamptz '2026-12-30 23:00:00 Europe/London' then
    raise exception 'guest invitations closed at 23:00 on 30 December.';
  end if;
  select coalesce(sum(
    1
    + greatest(coalesce((r->>'quota')::int, 3), 0)
    + greatest(coalesce((r->>'quota')::int, 3), 0) * greatest(coalesce((r->>'child_quota')::int, 3), 0)
  ), 0) into incoming
  from jsonb_array_elements(p_rows) r
  where not exists (
    select 1 from invites i
    where i.status <> 'revoked' and lower(i.email) = lower(r->>'email')
  );
  if reserved_places() + incoming > 5000 then raise exception 'that would go over the capacity of 5000.'; end if;
  return query
    insert into invites (name, email, level, quota, child_quota, access, child_access, payment_required, descendants_payment_required, token_hash)
    select r->>'name', lower(r->>'email'), 1, coalesce((r->>'quota')::int, 3), coalesce((r->>'child_quota')::int, 3),
      coalesce(nullif(lower(r->>'access'), ''), 'standard'),
      coalesce(nullif(lower(r->>'access'), ''), 'standard'),
      coalesce((r->>'payment_required')::boolean, false),
      coalesce((r->>'descendants_payment_required')::boolean, false),
      r->>'token_hash'
    from jsonb_array_elements(p_rows) r
    on conflict (lower(email)) where status <> 'revoked' do nothing
    returning *;
end $$;

create or replace function revoke_branch(p_id bigint)
returns void language sql as $$
  with recursive t as (
    select id from invites where id = p_id
    union all
    select i.id from invites i join t on i.parent_id = t.id
  )
  update invites set status = 'revoked' where id in (select id from t);
$$;

-- change how many guests someone can still add. people already on their list stay.
create or replace function set_quota(p_id bigint, p_quota int, p_child_quota int)
returns void language plpgsql as $$
declare
  me invites;
  kids int;
  over_name text;
  open_old int;
  open_new int;
  extra_old int;
  extra_new int;
  child_delta int := 0;
  delta int;
begin
  perform pg_advisory_xact_lock(1400);
  select * into me from invites where id = p_id and status <> 'revoked' for update;
  if not found then raise exception 'this person is not on the list.'; end if;
  if me.level >= 3 then raise exception 'this person can''t add guests.'; end if;
  if me.level >= 2 then
    p_child_quota := 0;
  elsif p_child_quota is null or p_child_quota < 0 or p_child_quota > 5000 or p_quota is null or p_quota < 0 or p_quota > 5000 then
    raise exception 'guest numbers must be from 0 to 5000.';
  end if;
  if p_quota is null or p_quota < 0 or p_quota > 5000 then
    raise exception 'guest numbers must be from 0 to 5000.';
  end if;

  select count(*)::int into kids from invites where parent_id = me.id and status <> 'revoked';
  if p_quota < kids then
    raise exception using message = 'they already have ' || kids || case when kids = 1 then ' guest.' else ' guests.' end;
  end if;

  if me.level < 2 then
    select c.name into over_name
    from invites c
    where c.parent_id = me.id and c.status <> 'revoked' and c.level < 3
      and (select count(*) from invites g where g.parent_id = c.id and g.status <> 'revoked') > p_child_quota
    limit 1;
    if over_name is not null then
      raise exception using message = over_name || ' already added more guests than that.';
    end if;
  end if;

  open_old := case when me.level < 3 then greatest(me.quota - kids, 0) else 0 end;
  open_new := greatest(p_quota - kids, 0);
  extra_old := case when me.level < 2 then open_old * greatest(me.child_quota, 0) else 0 end;
  extra_new := case when me.level < 2 then open_new * greatest(p_child_quota, 0) else 0 end;

  if me.level < 2 then
    select coalesce(sum(
      greatest(p_child_quota - ck.n, 0) - greatest(c.quota - ck.n, 0)
    ), 0)::int into child_delta
    from invites c
    cross join lateral (
      select count(*)::int as n from invites g where g.parent_id = c.id and g.status <> 'revoked'
    ) ck
    where c.parent_id = me.id and c.status <> 'revoked' and c.level < 3;
  end if;

  delta := (open_new + extra_new) - (open_old + extra_old) + child_delta;
  if reserved_places() + delta > 5000 then
    raise exception 'that would go over the capacity of 5000.';
  end if;

  update invites set quota = p_quota, child_quota = p_child_quota where id = me.id;
  if me.level < 2 then
    update invites set quota = p_child_quota
    where parent_id = me.id and status <> 'revoked' and level < 3;
  end if;
end $$;

revoke execute on function reserved_places() from public, anon, authenticated;
revoke execute on function add_guests(text, jsonb) from public, anon, authenticated;
revoke execute on function seed_invites(jsonb) from public, anon, authenticated;
revoke execute on function revoke_branch(bigint) from public, anon, authenticated;
revoke execute on function set_quota(bigint, int, int) from public, anon, authenticated;

grant execute on function reserved_places() to service_role;
grant execute on function add_guests(text, jsonb) to service_role;
grant execute on function seed_invites(jsonb) to service_role;
grant execute on function revoke_branch(bigint) to service_role;
grant execute on function set_quota(bigint, int, int) to service_role;
