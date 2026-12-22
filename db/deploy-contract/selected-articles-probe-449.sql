DO $probe$
DECLARE
 selection jsonb := '{"query":"","category":"headwords","languageCode":"nl","articles":{"all":false,"groups":["12345678-9abc-4def-b012-3456789abcde"]}}';
BEGIN
 IF NOT private.valid_training_library_selection_v1(selection)
   OR private.valid_training_library_selection_v1(jsonb_set(selection,'{articles,groups}','[]'))
   OR private.valid_training_library_selection_v1(jsonb_set(selection,'{articles,all}','"false"'))
   OR has_function_privilege('authenticated','private.training_library_selection_entry_ids_v1(uuid,uuid,text,jsonb)','EXECUTE') THEN
   RAISE EXCEPTION 'Invalid Library article selection contract';
 END IF;
END
$probe$;
