-- Lets an active admin delete files in the private "supplier-bills" bucket.
-- The bucket had INSERT, SELECT and UPDATE rules only, so when staff deleted a
-- supplier document the app removed its row but Storage kept the file.
-- Same rule as admin_delete_bill_slips. Deletes nothing by itself. Safe to re-run.
drop policy if exists admin_delete_supplier_bills on storage.objects;
create policy admin_delete_supplier_bills on storage.objects
  for delete to authenticated
  using (bucket_id = 'supplier-bills' and public.is_admin());
