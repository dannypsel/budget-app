-- Only the signed-in owner can read their own theme files. Writes are server-only.
create policy "Read own private theme files" on storage.objects
for select to authenticated using (
 bucket_id = 'pocketlens-themes'
 and (storage.foldername(name))[1] = (select auth.uid())::text
);
