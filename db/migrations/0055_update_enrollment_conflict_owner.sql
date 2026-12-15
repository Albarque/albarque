-- Install the ownership check on databases that already applied the baseline.
CREATE OR REPLACE FUNCTION public.om_redeem_update_enrollment(p_id uuid, p_secret_hash text, p_address_hash text, p_encrypted text, p_refresh_hash text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare e public.manager_update_enrollments;did uuid;
begin
 select * into e from public.manager_update_enrollments where id=p_id for update;
 if e.id is null or e.consumed_at is not null or e.expires_at<=now() or e.secret_hash is distinct from p_secret_hash then return null;end if;
 insert into public.manager_update_devices(user_id,transport,address_hash,encrypted_address,refresh_hash)
 values(e.user_id,'fcm',p_address_hash,p_encrypted,p_refresh_hash)
 on conflict(address_hash) do update set encrypted_address=excluded.encrypted_address,refresh_hash=excluded.refresh_hash,active=true,updated_at=now()
 -- Enforce ownership on the conflict row, including concurrent inserts.
 where manager_update_devices.user_id=excluded.user_id
 returning id into did;
 if not found then return null;end if;
 update public.manager_update_enrollments set consumed_at=now() where id=e.id;return did;
end $$;
