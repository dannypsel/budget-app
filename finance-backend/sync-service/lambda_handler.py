"""AWS Lambda entry point.

The deploy pipeline builds a Lambda container image (ECR) that expects module
`lambda_handler` with object `handler` — this exact contract. Mangum adapts
the FastAPI ASGI app to Lambda events, including the Lambda Function URL
payload format (v2.0) this service is invoked through.

Local dev does NOT use this file: run `uvicorn api:app` instead (see
scripts/local-dev.sh).
"""
from mangum import Mangum

from api import app, _refresh_user
from refresh_schedule import opted_in_user

_http = Mangum(app)


def handler(event, context):
    # Strict envelope excludes HTTP requests, even if their body is this JSON.
    # Neither the event nor any caller-supplied field can select a household.
    if event == {"operation": "scheduled-refresh"}:
        uid = opted_in_user()
        return _refresh_user(uid, scheduled=True) if uid else {"status": "disabled"}
    return _http(event, context)
