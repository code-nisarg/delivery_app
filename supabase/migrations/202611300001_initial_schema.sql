create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  role text not null default 'customer' check (role in ('customer', 'seller')),
  created_at timestamptz not null default now()
);

create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table public.design_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id),
  seller_id uuid references public.profiles (id),
  title text not null,
  material text not null check (material in ('PLA', 'PETG', 'ABS')),
  color text not null check (color in ('Cloud', 'Moss', 'Terracotta', 'Ink')),
  size text not null check (size in ('Small', 'Medium', 'Large')),
  design_file_path text not null,
  status text not null default 'submitted'
    check (status in ('submitted', 'accepted', 'printing', 'out_for_delivery', 'delivered', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index design_orders_owner_created_idx
  on public.design_orders (owner_id, created_at desc);
create index design_orders_seller_created_idx
  on public.design_orders (seller_id, created_at desc);
create index design_orders_status_idx
  on public.design_orders (status);

create function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger design_orders_updated_at
  before update on public.design_orders
  for each row execute procedure public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.design_orders enable row level security;

create policy "Users can view their own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('design-files', 'design-files', false, 52428800, array['application/octet-stream'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Customers can upload their own design files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'design-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Customers can view their own design files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'design-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
