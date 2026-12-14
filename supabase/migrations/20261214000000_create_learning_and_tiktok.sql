-- Learning videos uploaded or linked by Admin (files, direct URLs, or TikTok videos)
create table if not exists public.learning_videos (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  category text not null default 'Asas Kuih Talam',
  source_type text not null default 'upload'
    check (source_type in ('upload', 'tiktok', 'url')),
  video_url text not null,
  tiktok_video_id text not null default '',
  thumbnail_url text not null default '',
  duration text not null default '',
  is_published boolean not null default true,
  is_featured boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.learning_videos enable row level security;

grant select on public.learning_videos to anon, authenticated;
grant insert, update, delete on public.learning_videos to authenticated;

create policy "Published learning videos are readable by everyone"
  on public.learning_videos
  for select
  using (
    is_published = true
    or exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can insert learning videos"
  on public.learning_videos
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can update learning videos"
  on public.learning_videos
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can delete learning videos"
  on public.learning_videos
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

-- TikTok page link & Live notification settings managed by Admin
create table if not exists public.tiktok_settings (
  id text primary key default 'default',
  tiktok_handle text not null default 'nonitalam',
  studio_tiktok_handle text not null default 'studiononitalam',
  auto_sync_enabled boolean not null default true,
  is_live boolean not null default false,
  live_title text not null default 'Siaran Live Studio Noni Talam!',
  live_url text not null default 'https://www.tiktok.com/@nonitalam/live',
  live_started_at timestamptz,
  last_synced_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.tiktok_settings (id, tiktok_handle, studio_tiktok_handle, live_url)
values ('default', 'nonitalam', 'studiononitalam', 'https://www.tiktok.com/@nonitalam/live')
on conflict (id) do nothing;

alter table public.tiktok_settings enable row level security;

grant select on public.tiktok_settings to anon, authenticated;
grant insert, update on public.tiktok_settings to authenticated;

create policy "TikTok settings are readable by everyone"
  on public.tiktok_settings
  for select
  using (true);

create policy "Admins can insert tiktok settings"
  on public.tiktok_settings
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can update tiktok settings"
  on public.tiktok_settings
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

-- Enable Realtime updates so uploaded videos & Live pop-ups appear immediately
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'learning_videos'
  ) then
    alter publication supabase_realtime add table public.learning_videos;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tiktok_settings'
  ) then
    alter publication supabase_realtime add table public.tiktok_settings;
  end if;
end $$;

-- Storage bucket for admin-uploaded learning videos
insert into storage.buckets (id, name, public)
values ('learning-videos', 'learning-videos', true)
on conflict (id) do update set public = true;

create policy "Public can read learning video files"
  on storage.objects
  for select
  using (bucket_id = 'learning-videos');

create policy "Admins can upload learning video files"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'learning-videos'
    and exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can update learning video files"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'learning-videos'
    and exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can delete learning video files"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'learning-videos'
    and exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );
