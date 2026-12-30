"""Operator opt-in for one household. Only direct Lambda invocations can schedule."""
import datetime
import os
import uuid

from supabase_client import get_supabase


def opted_in_user():
    raw = os.getenv('SCHEDULED_REFRESH_USER_ID', '').strip()
    try:
        return str(uuid.UUID(raw)) if raw else None
    except ValueError:
        return None


def refresh(user_id, run, *, scheduled=False):
    if not user_id or user_id != opted_in_user():
        return {'status': 'disabled'} if scheduled else run(user_id)

    db = get_supabase()
    now = datetime.datetime.now(datetime.UTC)
    owner = str(uuid.uuid4())
    # UPDATE rechecks the predicates after waiting on a competing writer.
    db.table('refresh_leases').upsert({'user_id': user_id}, on_conflict='user_id',
                                      ignore_duplicates=True).execute()
    patch = {'owner': owner, 'available_at': (now + datetime.timedelta(minutes=16)).isoformat()}
    if scheduled:
        # Reserve before the first Plaid request. Even an aborted run consumes
        # its window, avoiding retry storms. Manual refresh bypasses cooldown.
        patch['schedule_after'] = (now + datetime.timedelta(hours=6)).isoformat()
    claim = db.table('refresh_leases').update(patch).eq('user_id', user_id).lte('available_at', now.isoformat())
    if scheduled:
        claim = claim.lte('schedule_after', now.isoformat())
    if not claim.execute().data:
        return {'status': 'busy'}
    try:
        return run(user_id)
    finally:
        db.table('refresh_leases').update({'owner': None, 'available_at': now.isoformat()}) \
            .eq('user_id', user_id).eq('owner', owner).execute()


def bank_due(item, now):
    """Check the minimum time since a successful refresh, per Plaid login."""
    period = item.get('refresh_interval', 'always')
    if period == 'never':
        return False
    days = {'daily': 1, 'weekly': 7, 'monthly': 30}.get(period)
    if not days or not item.get('last_synced_at'):
        return True
    previous = datetime.datetime.fromisoformat(item['last_synced_at'].replace('Z', '+00:00'))
    if previous.tzinfo is None:
        previous = previous.replace(tzinfo=datetime.UTC)
    return now >= previous + datetime.timedelta(days=days)


def due_banks(user_id):
    """Capture once before sync so its timestamps cannot suppress reconciliation."""
    db = get_supabase()
    try:
        rows = db.table('plaid_items').select('id,last_synced_at,refresh_interval') \
            .eq('user_id', user_id).eq('is_active', True).execute().data
    except Exception as exc:
        # During rollout all logins still use the original policy until the
        # preference column exists. Other errors must not override opt-outs.
        if getattr(exc, 'code', None) in ('42703', 'PGRST204'):
            return None
        raise
    now = datetime.datetime.now(datetime.UTC)
    return {row['id'] for row in rows if bank_due(row, now)}
