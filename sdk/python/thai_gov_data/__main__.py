"""CLI entry point: python3 -m thai_gov_data [--base-url URL] [--province SLUG] <command>."""

from __future__ import annotations

import argparse
import json
import sys

from .client import GovDataClient


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Thai Open Government Data Hub Python CLI (All 77 Provinces)")
    parser.add_argument("--base-url", default=None, help="Hub API base URL (default: https://thailand-gov-data.cloud.run)")
    parser.add_argument("--province", default="all", help="Province slug (default: all)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("stats")
    sub.add_parser("provinces")
    sub.add_parser("sources")

    p_search = sub.add_parser("search")
    p_search.add_argument("query")
    p_search.add_argument("--limit", type=int, default=10)

    p_datasets = sub.add_parser("datasets")
    p_datasets.add_argument("--q", default=None)
    p_datasets.add_argument("--category", default=None)
    p_datasets.add_argument("--format", default=None, dest="fmt")
    p_datasets.add_argument("--limit", type=int, default=20)

    p_detail = sub.add_parser("detail")
    p_detail.add_argument("dataset_id")

    p_records = sub.add_parser("records")
    p_records.add_argument("dataset_id")
    p_records.add_argument("--q", default="")
    p_records.add_argument("--limit", type=int, default=30)

    p_env = sub.add_parser("env")
    p_env.add_argument("--type", default="all", dest="metric_type")

    p_news = sub.add_parser("news")
    p_news.add_argument("--q", default=None)
    p_news.add_argument("--limit", type=int, default=10)

    p_ask = sub.add_parser("ask")
    p_ask.add_argument("message")

    args = parser.parse_args(argv)
    client = GovDataClient(base_url=args.base_url)

    if args.cmd == "stats":
        out = client.stats(args.province)
    elif args.cmd == "provinces":
        out = client.provinces()
    elif args.cmd == "sources":
        out = client.sources(args.province)
    elif args.cmd == "search":
        out = client.search(args.query, province=args.province, limit=args.limit)
    elif args.cmd == "datasets":
        out = client.datasets(
            province=args.province,
            q=args.q,
            category=args.category,
            fmt=args.fmt,
            limit=args.limit,
        )
    elif args.cmd == "detail":
        out = client.dataset_detail(args.dataset_id)
    elif args.cmd == "records":
        out = client.query_records(args.dataset_id, q=args.q, limit=args.limit)
    elif args.cmd == "env":
        out = client.environment(args.province, metric_type=args.metric_type)
    elif args.cmd == "news":
        out = client.news(args.province, q=args.q, limit=args.limit)
    elif args.cmd == "ask":
        out = client.ask(args.message, province=args.province)
    else:
        return 1

    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
