"""
Request metrics. A plain ASGI middleware rather than Starlette's BaseHTTPMiddleware, which runs
every request through an extra task and a memory stream.
"""

import time

from prometheus_client import Histogram
from starlette.datastructures import MutableHeaders

REQUEST_SECONDS = Histogram(
    "api_request_duration_seconds", "Time to serve a request", ["route", "status"],
    buckets=(0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5),
)


class MetricsMiddleware:
    """Times every HTTP request: a histogram for Prometheus and an X-Process-Time-Ms header."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        start, status = time.perf_counter(), 500

        async def send_timed(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                elapsed_ms = (time.perf_counter() - start) * 1000
                MutableHeaders(scope=message)["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
            await send(message)

        try:
            await self.app(scope, receive, send_timed)
        finally:
            # The route template, not the URL, so that the number of time series stays bounded.
            route = getattr(scope.get("route"), "path", "unmatched")
            REQUEST_SECONDS.labels(route, status).observe(time.perf_counter() - start)
