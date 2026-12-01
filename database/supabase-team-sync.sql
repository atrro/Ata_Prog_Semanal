BEGIN;

-- Sincronização automática da lista SharePoint MRP AREA (Supervisor, Líder Técnico, Stock Keeper por parque).
-- Um fluxo do Power Automate envia as linhas da lista; a função valida um token próprio (guardado só como hash bcrypt)
-- e grava as entradas no workspace SEM tocar nas atas. Aplique depois de database/supabase-public.sql.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.wp_sync_token (
  id text PRIMARY KEY CHECK(id='sharepoint'),
  token_hash text NOT NULL
);
ALTER TABLE public.wp_sync_token ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wp_sync_token FROM PUBLIC,anon,authenticated;

-- Define ou troca o token do fluxo. Execute manualmente no SQL Editor do Supabase.
CREATE OR REPLACE FUNCTION public.wp_set_sync_token(new_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF new_token IS NULL OR length(new_token) < 24 THEN
    RAISE EXCEPTION 'Sync token must have at least 24 characters' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.wp_sync_token(id,token_hash)
  VALUES('sharepoint', extensions.crypt(new_token, extensions.gen_salt('bf', 12)))
  ON CONFLICT (id) DO UPDATE SET token_hash=EXCLUDED.token_hash;
END;
$$;
REVOKE ALL ON FUNCTION public.wp_set_sync_token(text) FROM PUBLIC,anon,authenticated;

-- Recebe as linhas da lista. Não altera a revisão quando nada mudou, para não gerar conflito em sessões abertas.
CREATE OR REPLACE FUNCTION public.wp_sync_park_teams(sync_token text, entries jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_row public.wp_workspace%ROWTYPE; next_data jsonb;
BEGIN
  IF sync_token IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.wp_sync_token WHERE id='sharepoint' AND token_hash=extensions.crypt(sync_token, token_hash)
  ) THEN
    RAISE EXCEPTION 'Invalid sync token' USING ERRCODE='42501';
  END IF;
  IF entries IS NULL OR jsonb_typeof(entries) IS DISTINCT FROM 'array'
    OR jsonb_array_length(entries) > 5000 OR octet_length(entries::text) > 2097152 THEN
    RAISE EXCEPTION 'Invalid entries payload' USING ERRCODE='22023';
  END IF;
  SELECT * INTO current_row FROM public.wp_workspace WHERE id='public' FOR UPDATE;
  IF current_row.data->'parkTeamEntries' IS NOT DISTINCT FROM entries THEN
    RETURN current_row.revision;
  END IF;
  next_data := current_row.data || jsonb_build_object(
    'parkTeamEntries', entries,
    'parkTeamEntriesInfo', jsonb_build_object('updatedAt', to_char(now() AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'source', 'SharePoint · MRP AREA (automático)')
  );
  UPDATE public.wp_workspace SET data=next_data, revision=revision+1, updated_at=now() WHERE id='public';
  INSERT INTO public.wp_public_history(revision,data) VALUES(current_row.revision+1,next_data);
  RETURN current_row.revision+1;
END;
$$;
REVOKE ALL ON FUNCTION public.wp_sync_park_teams(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wp_sync_park_teams(text,jsonb) TO anon,authenticated;

COMMIT;
