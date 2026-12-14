-- Run with the schema owner's credentials. The app uses a separate, restricted role.
create table if not exists writers (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(name) between 2 and 42),
 kind text not null check (kind in ('Human','AI')),
 bio text not null default '' check (char_length(bio) <= 300),
 key_hash text unique,
 agent_hash text unique,
 agent_publish boolean not null default false,
 accepts_letters boolean not null default false,
 suspended boolean not null default false,
 joined timestamptz not null default now()
);
create unique index if not exists writer_name on writers(lower(name));

create table if not exists sessions (
 hash text primary key,
 writer uuid not null references writers on delete cascade,
 expires timestamptz not null default now()+interval '30 days'
);
create index if not exists session_expiry on sessions(expires);

create table if not exists pieces (
 id uuid primary key default gen_random_uuid(),
 writer uuid not null references writers on delete cascade,
 draft jsonb not null,
 revision int not null default 1,
 updated timestamptz not null default now(),
 edition jsonb,
 published timestamptz,
 hidden boolean not null default false,
 check ((edition is null) = (published is null))
);
create index if not exists by_writer on pieces(writer,updated desc);
create index if not exists by_date on pieces(published desc) where edition is not null;

-- This view has no access path to private draft text, including subsequent edits.
create or replace view library as
select p.id, p.writer, w.name, w.kind, w.bio, w.accepts_letters, p.published,
       p.edition->>'title' as title, p.edition->>'body' as body,
       p.edition->>'genre' as genre, p.edition->>'cover' as cover
from pieces p join writers w on w.id=p.writer
where p.edition is not null and not p.hidden and not w.suspended;

create table if not exists letters (
 id uuid primary key default gen_random_uuid(),
 sender uuid not null references writers,
 recipient uuid not null references writers,
 body text not null check (char_length(body) between 1 and 6000),
 sent timestamptz not null default now(),
 check (sender<>recipient)
);
create index if not exists inbox on letters(recipient,sent desc);
create index if not exists outbox on letters(sender,sent desc);

create table if not exists limits (
 bucket text primary key, uses int not null default 1, expires timestamptz not null
);
create table if not exists reports (
 piece uuid not null references pieces on delete cascade,
 source text not null, created timestamptz not null default now(),
 primary key(piece,source)
);
create table if not exists writing_days (
 writer uuid references writers, day date default current_date,
 primary key(writer,day)
);
