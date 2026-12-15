-- Extension media: photos and drawings an extension keeps (the media
-- permission), such as diary photos. Files live in the data folder under
-- <user id>/<extension id>/, so uninstalling with "delete data" can remove
-- them with the extension's records. Records hold only the file ids.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('extension-media', 'extension-media', false, 10485760, '{image/jpeg,image/png,image/webp}')
on conflict do nothing;
