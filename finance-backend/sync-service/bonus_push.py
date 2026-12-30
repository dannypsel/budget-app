"""Opt-in Web Push. Lock screens never receive financial or identity details."""
import logging
import os
from urllib.parse import urlsplit

import requests

log = logging.getLogger(__name__)


class PushSession(requests.Session):
    def post(self, url, **kwargs):
        kwargs['allow_redirects'] = False
        return super().post(url, **kwargs)


def supported(url):
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == 'https' and parsed.netloc in
                {'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'}
                and (parsed.netloc == 'web.push.apple.com' or parsed.path.startswith(('/wp/', '/fcm/send/', '/wpush/'))))
    except ValueError:
        return False


def deliver(db, uid):
    key, contact = os.getenv('VAPID_PRIVATE_KEY'), os.getenv('VAPID_SUBJECT')
    if not key or not contact:
        return
    from pywebpush import WebPushException, webpush
    subs = db.table('bonus_push_subscriptions').select('endpoint,keys').eq('user_id', uid).execute().data
    with PushSession() as session:
        for sub in subs:
            if not supported(sub['endpoint']):
                continue
            try:
                webpush(subscription_info={'endpoint': sub['endpoint'], 'keys': sub['keys']},
                        data='bonus_refund', vapid_private_key=key, vapid_claims={'sub': contact},
                        requests_session=session, timeout=5, ttl=86400)
            except WebPushException as exc:
                if getattr(exc.response, 'status_code', None) in (404, 410):
                    db.table('bonus_push_subscriptions').delete().eq('user_id', uid).eq(
                        'endpoint', sub['endpoint']).execute()
                else:
                    log.warning('Push service declined bonus alert')
            except Exception:
                log.warning('Bonus alert device unavailable')
