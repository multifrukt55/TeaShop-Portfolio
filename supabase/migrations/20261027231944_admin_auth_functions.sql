begin;
-- SECURITY INVOKER: только service_role имеет GRANT на RPC и приватные таблицы.
-- Только проверка перехода в Telegram Профиле. Не создаёт сессию и не расходует replay.
create function public.teashop_admin_telegram_owner(p_telegram_id bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from admin_private.admin_users where telegram_id=p_telegram_id and active and role='owner');
$$;
create function public.teashop_admin_session_get(p_token_hash text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('admin',jsonb_build_object('id',a.id,'role',a.role),'expiresAt',s.expires_at)
  from admin_private.admin_sessions s join admin_private.admin_users a on a.id=s.admin_id
  where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>now() and a.active and a.role='owner'
    and ((s.kind='telegram' and s.subject=a.telegram_id::text) or (s.kind='browser' and s.subject=a.auth_user_id::text));
$$;

create function public.teashop_admin_bootstrap_owner(p_telegram_id bigint, p_auth_user_id uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid;
begin
  perform pg_advisory_xact_lock(162026,1);
  if exists(select 1 from admin_private.admin_users) then raise exception 'OWNER_ALREADY_BOOTSTRAPPED'; end if;
  if p_telegram_id is null and p_auth_user_id is null then raise exception 'OWNER_ID_REQUIRED'; end if;
  insert into admin_private.admin_users(telegram_id,auth_user_id) values(p_telegram_id,p_auth_user_id) returning id into owner_id;
  insert into admin_private.audit_events(actor_id,action) values(owner_id,'owner.bootstrap');
  return owner_id;
end $$;

create function public.teashop_admin_telegram_login(p_telegram_id bigint,p_replay_hash text,p_token_hash text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid;
begin
  select id into owner_id from admin_private.admin_users where telegram_id=p_telegram_id and active and role='owner';
  if owner_id is null then return null; end if;
  delete from admin_private.login_replays where expires_at<now();
  insert into admin_private.login_replays(fingerprint,expires_at) values(p_replay_hash,now()+interval '6 minutes') on conflict do nothing;
  if not found then return jsonb_build_object('error','REPLAYED'); end if;
  insert into admin_private.admin_sessions(token_hash,admin_id,kind,subject) values(p_token_hash,owner_id,'telegram',p_telegram_id::text);
  insert into admin_private.audit_events(actor_id,action) values(owner_id,'session.telegram');
  return public.teashop_admin_session_get(p_token_hash);
end $$;

create function public.teashop_admin_rate_limit(p_key text,p_limit integer,p_seconds integer) returns boolean
language plpgsql security invoker set search_path='' as $$
declare count_hits integer;
begin
  if p_key !~ '^[a-f0-9]{64}$' or p_limit not between 1 and 100 or p_seconds not between 1 and 3600 then raise exception 'INVALID_LIMIT'; end if;
  delete from admin_private.auth_rate_limits where window_start<now()-interval '1 day';
  insert into admin_private.auth_rate_limits as limits(key,window_start,hits) values(p_key,now(),1)
  on conflict(key) do update set
    window_start=case when limits.window_start<=now()-make_interval(secs=>p_seconds) then now() else limits.window_start end,
    hits=case when limits.window_start<=now()-make_interval(secs=>p_seconds) then 1 else least(limits.hits+1,p_limit+1) end
  returning hits into count_hits;
  return count_hits<=p_limit;
end $$;

create function public.teashop_admin_challenge_create(p_token_hash text,p_email_hash text) returns void
language plpgsql security invoker set search_path='' as $$
begin
  delete from admin_private.auth_challenges where expires_at<now();
  insert into admin_private.auth_challenges(token_hash,email_hash) values(p_token_hash,p_email_hash);
end $$;
create function public.teashop_admin_challenge_attempt(p_token_hash text,p_email_hash text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  update admin_private.auth_challenges set attempts=attempts+1 where token_hash=p_token_hash and email_hash=p_email_hash and not used and expires_at>now() and attempts<5;
  return found;
end $$;
create function public.teashop_admin_browser_login(p_challenge_hash text,p_email_hash text,p_auth_user_id uuid,p_token_hash text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid;
begin
  update admin_private.auth_challenges set used=true where token_hash=p_challenge_hash and email_hash=p_email_hash and not used and expires_at>now() and attempts between 1 and 5;
  if not found then return null; end if;
  select id into owner_id from admin_private.admin_users where auth_user_id=p_auth_user_id and active and role='owner';
  if owner_id is null then return null; end if;
  insert into admin_private.admin_sessions(token_hash,admin_id,kind,subject) values(p_token_hash,owner_id,'browser',p_auth_user_id::text);
  insert into admin_private.audit_events(actor_id,action) values(owner_id,'session.browser');
  return public.teashop_admin_session_get(p_token_hash);
end $$;

create function public.teashop_admin_logout(p_token_hash text) returns void
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid;
begin
  update admin_private.admin_sessions set revoked_at=now() where token_hash=p_token_hash and revoked_at is null returning admin_id into owner_id;
  if owner_id is not null then insert into admin_private.audit_events(actor_id,action) values(owner_id,'session.logout'); end if;
end $$;
create function admin_private.protect_audit() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'AUDIT_IMMUTABLE'; end $$;
create trigger immutable_audit before update or delete on admin_private.audit_events for each row execute function admin_private.protect_audit();

do $$ declare f record; begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'teashop_admin_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
revoke all on all functions in schema admin_private from public,anon,authenticated;
grant execute on all functions in schema admin_private to service_role;
commit;
