"""Use PocketLens account closure, independent of visibility in totals."""


def closed_account_ids(supabase, user_id):
    rows = supabase.table('closed_card_accounts').select('account_id') \
        .eq('user_id', user_id).execute().data or []
    return {row['account_id'] for row in rows if row.get('account_id')}
