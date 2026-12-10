-- The roster trigger's function is only ever run by its triggers.
revoke execute on function public.hub_member_sync() from authenticated;
