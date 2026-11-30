create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  selected_role text;
begin
  selected_role := case
    when new.raw_user_meta_data ->> 'role' = 'seller' then 'seller'
    else 'customer'
  end;
  insert into public.profiles (id, email, role)
  values (new.id, new.email, selected_role);
  return new;
end;
$$;
