create table if not exists ticket_buyer_emails (
  email text primary key check (email = lower(trim(email))),
  imported_at timestamptz not null default now()
);

alter table ticket_buyer_emails enable row level security;

create or replace function replace_ticket_buyer_emails(p_emails text[])
returns int language plpgsql security definer set search_path = public as $$
declare imported int;
begin
  delete from ticket_buyer_emails;
  insert into ticket_buyer_emails (email)
  select distinct lower(trim(email))
  from unnest(p_emails) as email
  where trim(email) <> '';
  get diagnostics imported = row_count;
  return imported;
end;
$$;

revoke all on function replace_ticket_buyer_emails(text[]) from public, anon, authenticated;
grant execute on function replace_ticket_buyer_emails(text[]) to service_role;
revoke all on ticket_buyer_emails from anon, authenticated;
grant select, insert, delete on ticket_buyer_emails to service_role;
