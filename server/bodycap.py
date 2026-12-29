"""A ceiling on every request body, before any route reads it.

Routes read bodies whole (await request.body()), so the ceiling stands in front of all of them.
The declared length is refused at once; a body without one is cut off as it streams in.
"""
import re

from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

MOST = 320_000                                            # MCP messages, the largest ordinary body, go up to 300 KB
OWN = ((re.compile(r"/upload/[^/]+/part"), None),         # checks its own size as it reads (PART_MAX)
       (re.compile(r"/upload/[^/]+/finish"), 2_000_000),
       (re.compile(r"/api/admin/models/[^/]+/build"), 20_000_000))
TEXT = "הבקשה גדולה מדי."


def most(path):
    return next((n for rx, n in OWN if rx.fullmatch(path)), MOST)


class Middleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        cap = most(scope["path"]) if scope["type"] == "http" else None
        if cap is None:
            return await self.app(scope, receive, send)
        size = next((v for k, v in scope["headers"] if k == b"content-length"), b"0")
        if not size.isdigit() or len(size) > 15 or int(size) > cap:
            return await JSONResponse({"detail": TEXT}, status_code=413, headers={"Cache-Control": "no-store", "Connection": "close"})(scope, receive, send)
        got = 0

        async def counted():
            nonlocal got
            m = await receive()
            if m["type"] == "http.request":
                got += len(m.get("body") or b"")
                if got > cap:
                    raise HTTPException(413, TEXT, headers={"Connection": "close"})
            return m
        await self.app(scope, counted, send)
