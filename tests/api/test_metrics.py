import re


def _count(client, route, status):
    found = re.search(rf'api_request_duration_seconds_count{{route="{re.escape(route)}",status="{status}"}} (\S+)',
                      client.get("/metrics").text)
    return float(found[1]) if found else 0.0


def test_requests_are_counted_by_route_template_not_by_url(fakes):
    client, _, _ = fakes
    before = _count(client, "/api/v1/latest/{symbol}", 404)
    assert client.get("/api/v1/latest/BTC").status_code == 404  # no candle in the fakes
    response = client.get("/api/v1/latest/POL")
    assert float(response.headers["x-process-time-ms"]) >= 0
    assert _count(client, "/api/v1/latest/{symbol}", 404) == before + 2


def test_unknown_urls_share_one_series(fakes):
    client, _, _ = fakes
    before = _count(client, "unmatched", 404)
    client.get("/nope/1")
    client.get("/nope/2")
    assert _count(client, "unmatched", 404) == before + 2
