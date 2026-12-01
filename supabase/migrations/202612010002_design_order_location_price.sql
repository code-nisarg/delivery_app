alter table public.design_orders
  add column if not exists location text not null default ''
    check (char_length(location) <= 300),
  add column if not exists price numeric(10, 2)
    check (price is null or price >= 0);
