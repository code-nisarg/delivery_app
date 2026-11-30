alter table public.design_orders
  drop column if exists material,
  drop column if exists color,
  add column if not exists comment text not null default ''
    check (char_length(comment) <= 1000);

update storage.buckets
set allowed_mime_types = null
where id = 'design-files';
