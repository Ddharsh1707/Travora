-- =============================================================================
-- Rename, replace and delete documents on a travel request
-- (20261204200000_document_edits.sql). Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema tst;
grant usage on schema tst to authenticated, anon;
create function tst.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function tst.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function tst.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema tst to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('87000000-0000-0000-0000-0000000000a1', 'EDIR', 'Edit Director', 'edir@x.example', 'Management', 'admin'),
  ('87000000-0000-0000-0000-0000000000c1', 'EDSK', 'Edit Desk',     'edsk@x.example', 'Admin',      'company_admin'),
  ('87000000-0000-0000-0000-0000000000b1', 'ESM1', 'Edit Site',     'esm1@x.example', 'Projects',   'employee'),
  ('87000000-0000-0000-0000-0000000000b2', 'ESM2', 'Other Site',    'esm2@x.example', 'Projects',   'employee'),
  ('87000000-0000-0000-0000-0000000000e1', 'EE01', 'Ravi Fitter',   'ee01@x.example', 'Site',       'employee'),
  ('87000000-0000-0000-0000-0000000000e2', 'EE02', 'Sita Welder',   'ee02@x.example', 'Site',       'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('97000000-0000-0000-0000-0000000000a1', 'edir@x.example', now()),
  ('97000000-0000-0000-0000-0000000000c1', 'edsk@x.example', now()),
  ('97000000-0000-0000-0000-0000000000b1', 'esm1@x.example', now()),
  ('97000000-0000-0000-0000-0000000000b2', 'esm2@x.example', now()),
  ('97000000-0000-0000-0000-0000000000e1', 'ee01@x.example', now());

insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a7000000-0000-0000-0000-000000000001', '87000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', current_date + 4, 'Going home', 'flight'),
  ('a7000000-0000-0000-0000-000000000002', '87000000-0000-0000-0000-0000000000e2', 'Kakinada', 'Vizag',   current_date + 6, 'Other trip', 'train'),
  ('a7000000-0000-0000-0000-000000000003', '87000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Delhi',   current_date + 9, 'Training',   'flight');

set local role authenticated;

-- Teams: site manager 1 has Ravi, site manager 2 has Sita
select tst.login('97000000-0000-0000-0000-0000000000c1');
select public.site_manager_set('87000000-0000-0000-0000-0000000000b1', true);
select public.site_manager_set('87000000-0000-0000-0000-0000000000b2', true);
select public.site_manager_assign('87000000-0000-0000-0000-0000000000b1', array['87000000-0000-0000-0000-0000000000e1']::uuid[]);
select public.site_manager_assign('87000000-0000-0000-0000-0000000000b2', array['87000000-0000-0000-0000-0000000000e2']::uuid[]);

-- The MD approves; the Travel Desk adds the tickets
select tst.login('97000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'approved', 'Go ahead');
select public.decide_travel_request('a7000000-0000-0000-0000-000000000002', 'approved', 'Go ahead');
select public.decide_travel_request('a7000000-0000-0000-0000-000000000003', 'approved', 'Go ahead');

select tst.login('97000000-0000-0000-0000-0000000000c1');
insert into storage.objects (bucket_id, name) values
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf'),
  ('travel-documents', '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000002.pdf'),
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000003.pdf');
insert into public.documents (id, employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type, size_bytes) values
  ('d7000000-0000-0000-0000-000000000001', '87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000001', 'flight_ticket',
   '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf', 'flight.pdf', 'application/pdf', 1000),
  ('d7000000-0000-0000-0000-000000000002', '87000000-0000-0000-0000-0000000000e2', 'a7000000-0000-0000-0000-000000000002', 'train_ticket',
   '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000002.pdf', 'sita.pdf', 'application/pdf', 1000),
  ('d7000000-0000-0000-0000-000000000003', '87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000003', 'flight_ticket',
   '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000003.pdf', 'delhi.pdf', 'application/pdf', 1000);

-- --- Travel Desk: Rename ----------------------------------------------------------
select public.document_rename('d7000000-0000-0000-0000-000000000001', '  Chennai flight.pdf ');
select tst.ok((select original_filename = 'Chennai flight.pdf' and upload_filename = 'flight.pdf'
                 from public.documents where id = 'd7000000-0000-0000-0000-000000000001'),
  'travel desk: renames a ticket; the uploaded name is kept');
select public.document_rename('d7000000-0000-0000-0000-000000000001', 'Chennai flight (final).pdf');
select tst.ok((select upload_filename = 'flight.pdf' from public.documents where id = 'd7000000-0000-0000-0000-000000000001'),
  'travel desk: a second rename still remembers the uploaded name');
select tst.ok((select count(*) = 2 from public.audit_logs where action = 'document_renamed'
                 and entity_id = 'd7000000-0000-0000-0000-000000000001'),
  'travel desk: each rename is in the audit log');
select tst.throws($$select public.document_rename('d7000000-0000-0000-0000-000000000001', '   ')$$,
  'travel desk: an empty name is refused');
select tst.throws($$select public.document_rename('d7000000-0000-0000-0000-000000000001', '../other/ticket.pdf')$$,
  'travel desk: a name with folders is refused');

-- --- Direct changes are closed -----------------------------------------------------
select tst.throws($$update public.documents set archived_at = now() where id = 'd7000000-0000-0000-0000-000000000001'$$,
  'travel desk: cannot mark a document deleted directly');
select tst.throws($$update public.documents set upload_filename = 'x.pdf' where id = 'd7000000-0000-0000-0000-000000000001'$$,
  'travel desk: cannot rewrite the uploaded name directly');
select tst.throws($$delete from public.documents where id = 'd7000000-0000-0000-0000-000000000001'$$,
  'travel desk: cannot hard-delete a request document (Travel History keeps it)');

-- --- Travel Desk: Replace -----------------------------------------------------------
insert into storage.objects (bucket_id, name) values
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000001.png'),
  ('travel-documents', '87000000-0000-0000-0000-0000000000e2/c7000000-0000-0000-0000-000000000009.pdf');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-0000000000e2/c7000000-0000-0000-0000-000000000009.pdf', 'new.pdf', 'application/pdf', 2000)$$,
  'travel desk: the new file must be in the same employee''s folder');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000001.png', 'new.pdf', 'application/pdf', 2000)$$,
  'travel desk: the file type must match the file');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000404.pdf', 'new.pdf', 'application/pdf', 2000)$$,
  'travel desk: a file that was never uploaded is refused');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000003.pdf', 'new.pdf', 'application/pdf', 2000)$$,
  'travel desk: a file another document uses is refused');
select tst.ok(public.document_replace('d7000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000001.png', 'Chennai e-ticket.png', 'image/png', 2000) is not null,
  'travel desk: replaces the ticket with a new file');
select tst.ok((select archive_reason = 'replaced' and archived_by_name = 'Edit Desk' and replaced_by is not null and archived_at is not null
                 from public.documents where id = 'd7000000-0000-0000-0000-000000000001'),
  'travel desk: the old file is kept, marked replaced, by whom');
select tst.ok((select travel_request_id = 'a7000000-0000-0000-0000-000000000001' and document_type = 'flight_ticket'
                      and extraction_status = 'none' and original_filename = 'Chennai e-ticket.png' and archived_at is null
                 from public.documents
                where id = (select replaced_by from public.documents where id = 'd7000000-0000-0000-0000-000000000001')),
  'travel desk: the new file sits on the same request, not yet checked');
select tst.throws($$select public.document_rename('d7000000-0000-0000-0000-000000000001', 'again.pdf')$$,
  'travel desk: a replaced file cannot be changed again');
select tst.ok((select status::text = 'approved' from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000001'),
  'travel desk: the request status did not change');
select tst.ok((select count(*) = 3 from public.employee_travel_history('87000000-0000-0000-0000-0000000000e1')),
  'travel desk: Travel History still has the replaced file');

-- --- Site manager 1 (Ravi's team) ----------------------------------------------------
select tst.login('97000000-0000-0000-0000-0000000000b1');
select tst.ok((select count(*) = 2 and bool_and(original_filename <> 'Chennai flight (final).pdf') from public.site_team_tickets()),
  'site manager: sees only the current files');
select tst.ok(not private.sm_can_open_ticket('87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf'),
  'site manager: cannot open the replaced file');
select tst.ok(private.sm_can_open_ticket('87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000001.png'),
  'site manager: opens the new file');
select tst.ok((select count(*) = 3 from public.notifications where kind = 'ticket_site_team'
                 and recipient_id = '87000000-0000-0000-0000-0000000000b1'),
  'site manager: told about the replaced ticket from the Travel Desk');

-- Rename
select public.document_rename('d7000000-0000-0000-0000-000000000003', 'Delhi ticket.pdf');
select tst.ok((select original_filename = 'Delhi ticket.pdf' from public.site_team_tickets() where document_id = 'd7000000-0000-0000-0000-000000000003'),
  'site manager: renames a ticket on their team');

-- Other teams are refused
select tst.throws($$select public.document_rename('d7000000-0000-0000-0000-000000000002', 'mine.pdf')$$,
  'site manager: cannot rename another manager''s team document');
select tst.throws($$select public.document_remove('d7000000-0000-0000-0000-000000000002')$$,
  'site manager: cannot delete another manager''s team document');
select tst.throws($$insert into storage.objects (bucket_id, name) values
  ('travel-documents', '87000000-0000-0000-0000-0000000000e2/c7000000-0000-0000-0000-000000000002.pdf')$$,
  'site manager: cannot upload into another team''s folder');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000002',
  '87000000-0000-0000-0000-0000000000e2/c7000000-0000-0000-0000-000000000009.pdf', 'x.pdf', 'application/pdf', 2000)$$,
  'site manager: cannot replace another manager''s team document');

-- Replace with their own upload
insert into storage.objects (bucket_id, name) values
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000003.pdf'),
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000004.pdf');
select tst.ok((select count(*) = 4 from storage.objects where name like '87000000-0000-0000-0000-0000000000e1/%'),
  'site manager: in the team folder sees only their own uploads and the current tickets');
select tst.throws($$select public.document_replace('d7000000-0000-0000-0000-000000000003',
  '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf', 'x.pdf', 'application/pdf', 2000)$$,
  'site manager: cannot reuse a file someone else uploaded');
select tst.ok(public.document_replace('d7000000-0000-0000-0000-000000000003',
  '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000003.pdf', 'Delhi new.pdf', 'application/pdf', 3000) is not null,
  'site manager: replaces a ticket on their team');
select tst.ok((select count(*) = 3 from public.notifications where kind = 'ticket_site_team'
                 and recipient_id = '87000000-0000-0000-0000-0000000000b1'),
  'site manager: not told about their own replacement');

-- Failed-upload clean-up: their own unused file only
delete from storage.objects where name = '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000004.pdf';
delete from storage.objects where name = '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000003.pdf';
reset role;
select tst.ok(not exists (select 1 from storage.objects where name = '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000004.pdf'),
  'site manager: can remove their own unused upload');
select tst.ok(exists (select 1 from storage.objects where name = '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000003.pdf'),
  'site manager: cannot remove a file a document uses');
select tst.ok(exists (select 1 from storage.objects where name = '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf'),
  'replaced files stay in storage for the Travel History');
set local role authenticated;
select tst.login('97000000-0000-0000-0000-0000000000b1');

-- Delete
select public.document_remove((select document_id from public.site_team_tickets() where original_filename = 'Delhi new.pdf'));
select tst.ok((select count(*) = 1 from public.site_team_tickets()),
  'site manager: a deleted ticket disappears from their list');

-- --- The Travel Desk hears about it, and sees the history ---------------------------
select tst.login('97000000-0000-0000-0000-0000000000c1');
select tst.ok((select count(*) = 2 from public.notifications where kind = 'ticket_changed'
                 and recipient_id = '87000000-0000-0000-0000-0000000000c1'),
  'travel desk: told when a site manager replaces or deletes a ticket');
select tst.ok((select count(*) = 1 from public.documents where archive_reason = 'removed' and archived_by_name = 'Edit Site'),
  'travel desk: sees who deleted it');
select tst.ok((select count(*) = 4 from public.employee_travel_history('87000000-0000-0000-0000-0000000000e1')),
  'travel desk: every file is still in the Travel History');

-- --- Employees cannot edit ----------------------------------------------------------
select tst.login('97000000-0000-0000-0000-0000000000e1');
select tst.throws($$select public.document_rename((select replaced_by from public.documents where id = 'd7000000-0000-0000-0000-000000000001'), 'mine.pdf')$$,
  'employee: cannot rename their ticket');
select tst.throws($$select public.document_remove((select replaced_by from public.documents where id = 'd7000000-0000-0000-0000-000000000001'))$$,
  'employee: cannot delete their ticket');

-- --- Approvals stay in charge --------------------------------------------------------
-- The trip goes back to waiting (e.g. the approval is taken back): no replacing.
reset role;
update public.travel_requests set status = 'pending' where id = 'a7000000-0000-0000-0000-000000000001';
set local role authenticated;
select tst.login('97000000-0000-0000-0000-0000000000a1');
insert into storage.objects (bucket_id, name) values
  ('travel-documents', '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000005.pdf');
select tst.throws($$select public.document_replace((select replaced_by from public.documents where id = 'd7000000-0000-0000-0000-000000000001'),
  '87000000-0000-0000-0000-0000000000e1/c7000000-0000-0000-0000-000000000005.pdf', 'x.pdf', 'application/pdf', 2000)$$,
  'director: cannot replace a ticket while the trip is not approved');
select public.document_rename((select replaced_by from public.documents where id = 'd7000000-0000-0000-0000-000000000001'), 'Director named.png');
select tst.ok((select status::text = 'pending' from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000001'),
  'director: renaming does not approve the request');

rollback;
