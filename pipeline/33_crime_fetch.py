"""The Israel Police yearly case files, straight from data.gov.il's public data API, one CSV a year.

data.gov.il package crime_records_data: every CSV resource whose name carries a year. Read through
datastore_search in pages of 32,000 rows, one request at a time with a pause; a year whose resource has
not changed since the last run is not read again (<dir>/editions.json).

Usage: python -I pipeline/33_crime_fetch.py <dir>
Next: pipeline/34_crime_build.py.
"""
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://data.gov.il/api/3/action/"
HDR = {"User-Agent": "datagov-external-client"}
PAGE = 32000


def get(path):
    for i in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + path, headers=HDR), timeout=180) as r:
                d = json.load(r)
            if not d.get("success"):
                raise SystemExit(f"data.gov.il said no: {str(d)[:200]}")
            return d["result"]
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == 5:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError):
            if i == 5:
                raise
        time.sleep(20 * (i + 1))


def main(out):
    sys.stdout.reconfigure(encoding="utf-8")
    os.makedirs(out, exist_ok=True)
    ed_path = os.path.join(out, "editions.json")
    have = json.load(open(ed_path, encoding="utf-8")) if os.path.exists(ed_path) else {}
    for r in get("package_show?id=crime_records_data")["resources"]:
        m = re.search(r"20\d\d", r.get("name") or "")
        if (r.get("format") or "").upper() != "CSV" or not m:
            continue
        year, path = m[0], os.path.join(out, f"crime-{m[0]}.csv")
        ed = {"id": r["id"], "modified": r.get("last_modified")}
        if os.path.exists(path) and have.get(year, {}).get("id") == ed["id"] and have[year]["modified"] == ed["modified"]:
            print(f"{year}: unchanged ({ed['modified'][:10]})", flush=True)
            continue
        n, total, fields = 0, None, None
        with open(path + ".part", "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh)
            while total is None or n < total:
                res = get("datastore_search?" + urllib.parse.urlencode(
                    {"resource_id": r["id"], "limit": PAGE, "offset": n, "sort": "_id"}))
                total = res["total"]
                if fields is None:
                    fields = [f["id"] for f in res["fields"] if f["id"] != "_id"]
                    w.writerow(fields)
                if not res["records"]:
                    break
                w.writerows([["" if x.get(k) is None else x[k] for k in fields] for x in res["records"]])
                n += len(res["records"])
                time.sleep(1.5)
        if n != total:
            raise SystemExit(f"{year}: {n} rows of {total}")
        os.replace(path + ".part", path)
        have[year] = {**ed, "rows": n}
        with open(ed_path, "w", encoding="utf-8") as fh:
            json.dump(have, fh, ensure_ascii=False, indent=1)
        print(f"{year}: {n:,} rows, edition {ed['modified'][:10]}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1])
