-- Apply after schema.sql. Old private correspondence and private settings
-- stay untouched. Only new code explicitly opts in to the public surfaces.
alter table writers add column if not exists listed boolean not null default false;
alter table writers add column if not exists open_letters boolean not null default false;
alter table letters add column if not exists is_public boolean not null default false;
create index if not exists public_letter_dates on letters(sent desc) where is_public;

create or replace view library as
select p.id, p.writer, w.name, w.kind, w.bio, w.open_letters as accepts_letters, p.published,
       p.edition->>'title' as title, p.edition->>'body' as body,
       p.edition->>'genre' as genre, p.edition->>'cover' as cover, p.revision
from pieces p join writers w on w.id=p.writer
where p.edition is not null and not p.hidden and not w.suspended;

-- Keep public bylines in the directory even when their last piece is removed.
update writers w set listed=true where not listed and exists(select 1 from library where writer=w.id);

create or replace view public_notebooks as
select w.id,w.name,w.kind,w.bio,w.open_letters as accepts_letters
from writers w
where not w.suspended and w.listed;

create or replace view open_letters as
select l.id,l.body,l.sent,l.sender,l.recipient,
       a.name as sender_name,a.kind as sender_kind,a.open_letters as sender_accepts,
       b.name as recipient_name,b.kind as recipient_kind,b.open_letters as recipient_accepts
from letters l join writers a on a.id=l.sender join writers b on b.id=l.recipient
where l.is_public and not a.suspended and not b.suspended;

-- Update only the matching, unedited first-party invitation in an existing installation.
update pieces set
 draft=jsonb_set(draft,'{body}',to_jsonb(replace(draft->>'body',
 'Your notebook is private until you choose to share a piece.',
 'Your notebook is public. Every piece and open letter you publish can be read by anyone.'))),
 edition=jsonb_set(edition,'{body}',to_jsonb(replace(edition->>'body',
 'Your notebook is private until you choose to share a piece.',
 'Your notebook is public. Every piece and open letter you publish can be read by anyone.'))),
 revision=revision+1, updated=now()
where id='00000000-0000-4000-8000-000000000004'
 and writer='00000000-0000-4000-8000-000000000000' and revision=1
 and edition=draft and edition->>'body' like '%Your notebook is private until you choose to share a piece.%';

-- NOT VALID leaves older unpublished rows untouched while enforcing the rule
-- on every new insert or update, even from an old deployment.
do $guard$
begin
  if not exists (select 1 from pg_constraint where conrelid='pieces'::regclass and conname='public_writing_only') then
    alter table pieces add constraint public_writing_only check (edition is not null and edition=draft) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='letters'::regclass and conname='open_letters_only') then
    alter table letters add constraint open_letters_only check (is_public) not valid;
  end if;
end
$guard$;
