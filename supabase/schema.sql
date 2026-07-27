-- Fridger cloud schema
-- Run this complete file in Supabase > SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  brand text,
  category text,
  quantity integer not null default 1 check (quantity >= 1),
  unit text,
  barcode text,
  expiration_date date,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  product_image_url text,
  source text not null default 'manual' check (source in ('barcode', 'manual')),
  status text not null default 'active' check (status = 'active'),
  schema_version integer not null default 1 check (schema_version >= 1)
);

create index if not exists products_user_id_idx on public.products(user_id);
create index if not exists products_user_expiration_idx on public.products(user_id, expiration_date);
create index if not exists products_user_barcode_idx on public.products(user_id, barcode);
create index if not exists products_user_added_idx on public.products(user_id, added_at desc);

create or replace function public.set_fridger_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_products_updated_at on public.products;
create trigger set_products_updated_at
before update on public.products
for each row execute function public.set_fridger_updated_at();

alter table public.products enable row level security;

revoke all on public.products from anon;
grant select, insert, update, delete on public.products to authenticated;

drop policy if exists "Users can read own products" on public.products;
create policy "Users can read own products"
on public.products for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own products" on public.products;
create policy "Users can insert own products"
on public.products for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own products" on public.products;
create policy "Users can update own products"
on public.products for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own products" on public.products;
create policy "Users can delete own products"
on public.products for delete
to authenticated
using ((select auth.uid()) = user_id);

-- Enable real-time inventory updates on another signed-in device.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'products'
  ) then
    execute 'alter publication supabase_realtime add table public.products';
  end if;
end $$;
