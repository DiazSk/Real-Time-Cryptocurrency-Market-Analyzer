"""python -m src.lake [archive|verify [YYYY-MM-DD]] — see archive.py and verify.py."""

import argparse
import logging
import sys
from datetime import date

import psycopg2
from pyiceberg.catalog.sql import SqlCatalog

from src.config import LAKE_CATALOG, LOG_LEVEL, POSTGRES_CONNECT_KWARGS
from src.lake.archive import archive, newest_day, trades_table
from src.lake.verify import verify_day


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("what", nargs="?", choices=["archive", "verify"], default="archive")
    parser.add_argument("day", nargs="?", type=date.fromisoformat, help="day to verify (default: the newest in the lake)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=LOG_LEVEL, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    table = trades_table(SqlCatalog("lake", **LAKE_CATALOG))
    conn = psycopg2.connect(**POSTGRES_CONNECT_KWARGS)
    try:
        if args.what == "archive":
            print("trades archived per day:", {str(d): n for d, n in archive(conn, table).items()})
            return
        day = args.day or newest_day(table)
        if day is None:
            print("nothing archived yet: a day is archived once it is over (UTC)")
            return
        candles, wrong = verify_day(conn, table, day)
        print(f"{day}: {candles} candles rebuilt from the lake, {wrong} differ from TimescaleDB")
        if wrong or not candles:
            sys.exit(1)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
