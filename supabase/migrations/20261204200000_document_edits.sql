-- =============================================================================
-- Rename, replace and delete the documents on a travel request
--
-- What this does:
--  * Three actions for a ticket or other document attached to a travel request:
--      document_rename(document, new name)   changes the name people see
--      document_replace(document, new file)  swaps in a newly uploaded file
--      document_remove(document)             takes it off the request
--  * Nothing is ever lost. Replace and Delete do not erase the old file: the
--    old row is marked "replaced" or "deleted" (archived_at, archive_reason,
--    who and when) and stays in the employee's Travel History for the Travel
--    Desk and the MD/Director, as the Travel History requires. Everyone else
--    (the employee, the site manager, the request lists) sees only the current
--    file. A rename keeps the name the file was uploaded with (upload_filename).
--  * Every change is written to the audit log.
--  * Request documents can no longer be hard-deleted or have these columns
--    changed through the API; only the three functions above can.
--
-- Who can do what:
--  * Travel Desk and MD/Director: any request document in their own company.
--  * Site manager: only documents on trips of employees currently on their own
--    team. Another site manager's team is refused. They may upload a
--    replacement file into those employees' folders, and open or clean up only
--    the files they uploaded themselves that are not in use. Their changes are
--    sent to the Travel Desk and the MD/Director as a notification.
--  * Employees: no change (they cannot edit; they see the current files only).
--
-- Approvals are untouched: these functions never change a travel request. A
-- replacement is a new ticket row, so the existing ticket rules still apply
-- (the request must be approved or booked, and anything later migrations add,
-- such as MD approval before ticketing).
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. What happened to a document
-- ---------------------------------------------------------------------------
alter table public.documents
  add column if not exists archived_at      timestamptz,
  add column if not exists archived_by      uuid references auth.users (id) on delete set null,
  add column if not exists archived_by_name text,
  add column if not exists archive_reason   text check (archive_reason is null or archive_reason in ('replaced', 'removed')),
  add column if not exists replaced_by      uuid references public.documents (id) on delete set null,
  add column if not exists upload_filename  text check (upload_filename is null or char_length(upload_filename) between 1 and 255);

create index if not exists documents_request_current_idx
  on public.documents (travel_request_id) where travel_request_id is not null and archived_at is null;

-- Signed-in users cannot change these columns or hard-delete a request
-- document directly; the functions below run as trapple_definer.
create or replace function private.guard_document_edits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.travel_request_id is not null then
      raise exception 'Documents on a travel request are kept for the Travel History. Use Delete on the request instead.' using errcode = '42501';
    end if;
    return old;
  end if;
  if old.archived_at is not null then
    raise exception 'This document was replaced or deleted and can no longer be changed' using errcode = '42501';
  end if;
  if new.archived_at is distinct from old.archived_at
     or new.archived_by is distinct from old.archived_by
     or new.archived_by_name is distinct from old.archived_by_name
     or new.archive_reason is distinct from old.archive_reason
     or new.replaced_by is distinct from old.replaced_by
     or new.upload_filename is distinct from old.upload_filename then
    raise exception 'Use Rename, Replace or Delete to change a document' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists documents_edit_guard on public.documents;
create trigger documents_edit_guard
  before update or delete on public.documents
  for each row execute function private.guard_document_edits();

-- ---------------------------------------------------------------------------
-- 2. Who may change a document: 'staff', 'site_manager', or an error
-- ---------------------------------------------------------------------------
create or replace function private.document_edit_scope(p_document uuid)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_me  uuid := private.current_profile_id();
  v_doc public.documents;
begin
  if v_me is null or private.current_app_role() is null then
    raise exception 'Please sign in again' using errcode = '42501';
  end if;
  if not private.is_manager() and not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only the Travel Desk, the MD/Director or a site manager can change these documents' using errcode = '42501';
  end if;
  select * into v_doc from public.documents d
   where d.id = p_document and d.company_id = private.current_company_id();
  if v_doc.id is null then
    raise exception 'That document was not found' using errcode = 'P0002';
  end if;
  if v_doc.archived_at is not null then
    raise exception 'This document was already replaced or deleted' using errcode = '22023';
  end if;
  if v_doc.travel_request_id is null then
    raise exception 'Only tickets and documents on a travel request can be changed here' using errcode = '22023';
  end if;
  if private.is_manager() then
    return 'staff';
  end if;
  if exists (select 1 from public.site_managers s where s.profile_id = v_me)
     and exists (select 1 from public.site_manager_assignments a
                  where a.employee_id = v_doc.employee_id
                    and a.site_manager_id = v_me
                    and a.company_id = private.current_company_id()) then
    return 'site_manager';
  end if;
  raise exception 'You can only change documents on trips of your own team' using errcode = '42501';
end;
$$;

-- A file name people see: trimmed, 1 to 255 characters, no folders or control characters.
create or replace function private.clean_document_name(p_name text)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_name, ''));
begin
  if v = '' then
    raise exception 'Type a name for the document' using errcode = '22023';
  end if;
  if char_length(v) > 255 then
    raise exception 'Please keep the name under 255 characters' using errcode = '22001';
  end if;
  if v ~ '[/\\[:cntrl:]]' then
    raise exception 'The name cannot contain / or \' using errcode = '22023';
  end if;
  return v;
end;
$$;

-- Tell the Travel Desk and the MD/Director when a site manager changes a ticket.
create or replace function private.notify_document_edit(p_doc public.documents, p_what text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req  public.travel_requests;
  v_name text;
begin
  select * into v_req from public.travel_requests where id = p_doc.travel_request_id;
  select full_name into v_name from public.profiles where id = p_doc.employee_id;
  perform private.notify_people(private.notify_staff_ids(private.current_company_id()), 'ticket_changed',
    'Site manager ' || p_what || ' a ticket',
    concat_ws(' · ', v_name, p_doc.original_filename, private.notify_route(v_req.origin, v_req.destination, v_req.departure_date),
              'by ' || private.sm_name(private.current_profile_id())),
    '/travel/requests', 'document', p_doc.id::text);
exception when others then
  raise warning 'notification for document % not written: %', p_doc.id, sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Rename
-- ---------------------------------------------------------------------------
create or replace function public.document_rename(p_document uuid, p_name text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_scope text := private.document_edit_scope(p_document);
  v_name  text := private.clean_document_name(p_name);
  v_old   text;
begin
  select original_filename into v_old from public.documents where id = p_document for update;
  if v_old = v_name then
    return;
  end if;
  update public.documents
     set upload_filename = coalesce(upload_filename, original_filename),
         original_filename = v_name
   where id = p_document;
  perform private.write_audit('document_renamed', 'document', p_document::text,
    jsonb_build_object('from', v_old, 'to', v_name, 'as', v_scope));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Replace: the new file is uploaded first, then swapped in here
-- ---------------------------------------------------------------------------
create or replace function public.document_replace(
  p_document uuid, p_storage_path text, p_filename text, p_mime text, p_size bigint)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_scope  text := private.document_edit_scope(p_document);
  v_name   text := private.clean_document_name(p_filename);
  v_doc    public.documents;
  v_status text;
  v_ext    text;
  v_new    uuid;
begin
  select * into v_doc from public.documents where id = p_document for update;
  select r.status::text into v_status from public.travel_requests r where r.id = v_doc.travel_request_id;
  if v_status is null or v_status not in ('approved', 'booked') then
    raise exception 'This trip is not open for tickets now, so its tickets cannot be replaced' using errcode = '22023';
  end if;

  if p_mime is null or p_mime not in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp') then
    raise exception 'Upload a PDF, PNG, JPG or WebP file' using errcode = '22023';
  end if;
  v_ext := lower(substring(coalesce(p_storage_path, '') from '\.([a-z]+)$'));
  if p_storage_path is null
     or p_storage_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|png|jpg|jpeg|webp)$'
     or split_part(p_storage_path, '/', 1) <> v_doc.employee_id::text
     or (case p_mime when 'application/pdf' then v_ext <> 'pdf'
                     when 'image/png' then v_ext <> 'png'
                     when 'image/jpeg' then v_ext not in ('jpg', 'jpeg')
                     else v_ext <> 'webp' end) then
    raise exception 'The new file was not stored in the right place. Please try again.' using errcode = '22023';
  end if;
  if p_size is null or p_size <= 0 or p_size > 10485760 then
    raise exception 'The file must be smaller than 10 MB' using errcode = '22023';
  end if;
  if exists (select 1 from public.documents d where d.storage_path = p_storage_path) then
    raise exception 'That file is already in use' using errcode = '22023';
  end if;
  -- The file must really be there; a site manager may only use a file they uploaded.
  if not exists (select 1 from storage.objects o
                  where o.bucket_id = 'travel-documents' and o.name = p_storage_path
                    and (v_scope = 'staff' or o.owner = auth.uid())) then
    raise exception 'The new file was not found. Please upload it again.' using errcode = '22023';
  end if;

  -- A new ticket row: the usual ticket rules (approved request, same employee) apply.
  insert into public.documents
    (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type, size_bytes, uploaded_by)
  values
    (v_doc.employee_id, v_doc.travel_request_id, v_doc.document_type, p_storage_path, v_name, p_mime, p_size, auth.uid())
  returning id into v_new;

  update public.documents
     set archived_at = now(),
         archived_by = auth.uid(),
         archived_by_name = left(private.sm_name(private.current_profile_id()), 200),
         archive_reason = 'replaced',
         replaced_by = v_new
   where id = p_document;

  perform private.write_audit('document_replaced', 'document', p_document::text,
    jsonb_build_object('new_document', v_new, 'old_name', v_doc.original_filename, 'new_name', v_name, 'as', v_scope));
  if v_scope = 'site_manager' then
    perform private.notify_document_edit(v_doc, 'replaced');
  end if;
  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Delete: off the request for everyone; kept in the Travel History
-- ---------------------------------------------------------------------------
create or replace function public.document_remove(p_document uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_scope text := private.document_edit_scope(p_document);
  v_doc   public.documents;
begin
  select * into v_doc from public.documents where id = p_document for update;
  update public.documents
     set archived_at = now(),
         archived_by = auth.uid(),
         archived_by_name = left(private.sm_name(private.current_profile_id()), 200),
         archive_reason = 'removed'
   where id = p_document;
  perform private.write_audit('document_removed', 'document', p_document::text,
    jsonb_build_object('name', v_doc.original_filename, 'as', v_scope));
  if v_scope = 'site_manager' then
    perform private.notify_document_edit(v_doc, 'deleted');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Site managers: current files only, and uploading a replacement
-- ---------------------------------------------------------------------------
-- Same as 20261203230000, but replaced or deleted files are left out.
create or replace function public.site_team_tickets()
returns table (
  document_id uuid, employee_id uuid, employee_name text, employee_code text,
  document_type text, original_filename text, storage_path text, mime_type text, uploaded_at timestamptz,
  travel_request_id uuid, trip_origin text, trip_destination text, trip_date date, trip_return_date date, trip_status text,
  site_request_id uuid, site_request_type text, site_request_label text, site_request_status text, site_request_route text,
  open_request_id uuid)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := private.current_profile_id();
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'You are not a site manager' using errcode = '42501';
  end if;
  return query
    select d.id, p.id, p.full_name, p.employee_id,
           d.document_type::text, d.original_filename, d.storage_path, d.mime_type, d.created_at,
           t.id, t.origin, t.destination, t.departure_date, t.return_date, t.status::text,
           sr.id, sr.request_type, sr.request_label, sr.status, sr.route,
           o.id
      from public.site_manager_assignments a
      join public.profiles p on p.id = a.employee_id
      join public.documents d on d.employee_id = p.id and d.travel_request_id is not null and d.archived_at is null
      join public.travel_requests t on t.id = d.travel_request_id
      left join lateral (select r.id, r.request_type, r.request_label, r.status, r.route
                           from public.demobilization_requests r
                          where r.travel_request_id = t.id
                          order by r.submitted_at desc limit 1) sr on true
      left join lateral (select r.id from public.demobilization_requests r
                          where r.employee_id = p.id and r.status in ('pending', 'more_info') limit 1) o on true
     where a.site_manager_id = v_me
       and a.company_id = private.current_company_id()
     order by d.created_at desc
     limit 500;
end;
$$;

-- Same as 20261203230000, but a replaced or deleted file can no longer be opened.
create or replace function private.sm_can_open_ticket(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.documents d
      join public.site_manager_assignments a on a.employee_id = d.employee_id
      join public.site_managers s on s.profile_id = a.site_manager_id
     where d.storage_path = p_name
       and d.travel_request_id is not null
       and d.archived_at is null
       and a.site_manager_id = private.current_profile_id()
       and a.company_id = private.current_company_id())
$$;

-- Same as 20261203230000, but a site manager is not told about a ticket they replaced themselves.
create or replace function private.notify_site_team_ticket()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req   public.travel_requests;
  v_sm    uuid;
  v_name  text;
  v_label text := initcap(replace(new.document_type::text, '_', ' '));
begin
  if new.travel_request_id is null
     or (tg_op = 'UPDATE' and new.travel_request_id is not distinct from old.travel_request_id) then
    return new;
  end if;
  select a.site_manager_id into v_sm
    from public.site_manager_assignments a
   where a.employee_id = new.employee_id
     and exists (select 1 from public.site_managers s where s.profile_id = a.site_manager_id);
  if v_sm is null or v_sm = private.current_profile_id() then
    return new;
  end if;
  select * into v_req from public.travel_requests where id = new.travel_request_id;
  select full_name into v_name from public.profiles where id = new.employee_id;
  perform private.notify_people(array[v_sm], 'ticket_site_team', 'Ticket ready for your site team',
    concat_ws(' · ', v_name, v_label, private.notify_route(v_req.origin, v_req.destination, v_req.departure_date)),
    '/travel/site-tickets', 'document', new.id::text);
  return new;
exception when others then
  raise warning 'site manager notification for document % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

-- Is this storage folder an employee on the signed-in site manager's team?
create or replace function private.sm_team_folder(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.site_manager_assignments a
      join public.site_managers s on s.profile_id = a.site_manager_id
     where a.employee_id = private.try_uuid((storage.foldername(p_name))[1])
       and a.site_manager_id = private.current_profile_id()
       and a.company_id = private.current_company_id())
$$;

-- Is a document (current, replaced or deleted) using this file?
create or replace function private.document_path_in_use(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.documents d where d.storage_path = p_name)
$$;

-- Upload a replacement into a team member's folder (PDF or picture only).
drop policy if exists travel_documents_insert_site_team on storage.objects;
create policy travel_documents_insert_site_team on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'travel-documents'
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|png|jpg|jpeg|webp)$'
    and private.sm_team_folder(name)
  );

-- See their own uploads there (needed to finish the upload and the replace).
drop policy if exists travel_documents_select_site_own on storage.objects;
create policy travel_documents_select_site_own on storage.objects
  for select to authenticated
  using (bucket_id = 'travel-documents' and owner = auth.uid() and private.sm_team_folder(name));

-- Clean up their own upload if the replace failed; never a file a document uses.
drop policy if exists travel_documents_delete_site_own on storage.objects;
create policy travel_documents_delete_site_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'travel-documents' and owner = auth.uid() and private.sm_team_folder(name)
         and not private.document_path_in_use(name));

-- ---------------------------------------------------------------------------
-- 7. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  execute 'revoke all on function private.guard_document_edits() from public, anon, authenticated';
  execute 'revoke all on function private.document_edit_scope(uuid) from public, anon, authenticated';
  execute 'revoke all on function private.clean_document_name(text) from public, anon, authenticated';
  execute 'revoke all on function private.notify_document_edit(public.documents, text) from public, anon, authenticated';
  foreach f in array array['private.sm_team_folder(text)', 'private.document_path_in_use(text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.document_rename(uuid, text)', 'public.document_replace(uuid, text, text, text, bigint)',
    'public.document_remove(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  execute 'grant execute on function private.document_edit_scope(uuid) to trapple_definer';
  execute 'grant execute on function private.clean_document_name(text) to trapple_definer';
  execute 'grant execute on function private.notify_document_edit(public.documents, text) to trapple_definer';
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'private.document_edit_scope(uuid)', 'private.notify_document_edit(public.documents, text)',
    'private.sm_team_folder(text)', 'private.document_path_in_use(text)',
    'public.document_rename(uuid, text)', 'public.document_replace(uuid, text, text, text, bigint)',
    'public.document_remove(uuid)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';
