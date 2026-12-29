"""xhostd's built-in sign-in (SSO) for the analysis workspace and its MCP server.

xhostd serves /xhost-auth/login and /xhost-auth/logout on every hostname of the environment
(the custom domains too). After a sign-in the cookie __Host-xhost_id holds a JWT signed RS256
by https://auth.xhostd.com whose `aud` is the hostname. We check it ourselves against the
JWKS, so a token minted for another xhostd site is refused. The sign-in only says who the
person is; who may analyse is ours to decide: everyone with a verified address, or only the
addresses in ANALYSIS_EMAILS when that variable is set.

No new dependency: RS256 is checked with Python integers (PKCS#1 v1.5, the whole encoded
block compared in constant time, never parsed).

Locally (localhost only) XAUTH_DEV_EMAIL stands in for a sign-in, for tests.
"""
import base64, hashlib, hmac, json, os, threading, time, urllib.parse, urllib.request

ISS = "https://auth.xhostd.com"
JWKS_URL = ISS + "/xhost-auth/jwks"
COOKIE = "__Host-xhost_id"
UA = "omap.org.il analysis (+https://omap.org.il/about)"
LOCAL = {"localhost", "127.0.0.1", "::1", "[::1]"}

# DER prefix of a SHA-256 DigestInfo (RFC 8017, 9.2)
_SHA256_INFO = bytes.fromhex("3031300d060960864801650304020105000420")

_keys = {}          # kid -> (n, e)
_keys_at = 0.0
_keys_lock = threading.Lock()


def _b64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _int(s):
    return int.from_bytes(_b64(s), "big")


def _fetch_keys(force=False):
    """The signing keys, cached an hour; an unknown kid refetches at most once a minute."""
    global _keys, _keys_at
    with _keys_lock:
        age = time.time() - _keys_at
        if _keys and age < 3600 and not (force and age > 60):
            return _keys
        try:
            req = urllib.request.Request(JWKS_URL, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=8) as r:
                doc = json.loads(r.read())
            keys = {}
            for k in doc.get("keys", []):
                if k.get("kty") == "RSA" and k.get("n") and k.get("e") and k.get("use", "sig") == "sig":
                    keys[k.get("kid", "")] = (_int(k["n"]), _int(k["e"]))
            if keys:
                _keys, _keys_at = keys, time.time()
        except Exception as e:
            print("xauth: jwks fetch failed", repr(e)[:200], flush=True)
            _keys_at = time.time() - 3600 + 60 if not _keys else _keys_at   # retry in a minute
        return _keys


def rsa_sha256_ok(n, e, msg, sig):
    k = (n.bit_length() + 7) // 8
    if len(sig) != k or k < 256:          # 2048-bit keys at least
        return False
    s = int.from_bytes(sig, "big")
    if s >= n:
        return False
    m = pow(s, e, n).to_bytes(k, "big")
    want = b"\x00\x01" + b"\xff" * (k - 3 - len(_SHA256_INFO) - 32) + b"\x00" + _SHA256_INFO + hashlib.sha256(msg).digest()
    return hmac.compare_digest(m, want)


def allowed_hosts():
    vals = [os.environ.get(k, "") for k in ("XHOSTD_HOSTNAME", "XHOSTD_DOMAINS", "XHOST_HOSTNAME", "XHOST_DOMAINS", "APP_HOSTS")]
    return {h for v in vals for h in v.lower().replace(",", " ").split() if h}


def verify(token, host, now=None, keys=None):
    """{email, name, iat} for a valid token minted for this host, else None."""
    if not token or token.count(".") != 2:
        return None
    host = (host or "").lower()
    if host not in allowed_hosts():
        return None
    try:
        h64, p64, s64 = token.split(".")
        head, claims, sig = json.loads(_b64(h64)), json.loads(_b64(p64)), _b64(s64)
    except Exception:
        return None
    if head.get("alg") != "RS256":
        return None
    ks = keys if keys is not None else _fetch_keys()
    key = ks.get(head.get("kid", ""))
    if key is None and keys is None:
        key = _fetch_keys(force=True).get(head.get("kid", ""))
    if key is None or not rsa_sha256_ok(key[0], key[1], (h64 + "." + p64).encode(), sig):
        return None
    now = now or time.time()
    aud = claims.get("aud")
    auds = aud if isinstance(aud, list) else [aud]
    if claims.get("iss") != ISS or host not in auds:
        return None
    if not isinstance(claims.get("exp"), (int, float)) or claims["exp"] < now - 30:
        return None
    if isinstance(claims.get("nbf"), (int, float)) and claims["nbf"] > now + 30:
        return None
    # xhostd signs in with Google only and does not send email_verified (its openid-configuration,
    # 2026-12-28); were it ever sent, anything but true is refused
    email = str(claims.get("email") or "").strip().lower()
    if not email or "@" not in email or claims.get("email_verified", True) is not True:
        return None
    return {"email": email, "name": claims.get("name") or None, "iat": claims.get("auth_time") or claims.get("iat")}


def permitted(email):
    """Who may analyse: everyone signed in, or ANALYSIS_EMAILS when set (comma or space list;
    an entry starting with @ allows a whole domain)."""
    lst = [x for x in os.environ.get("ANALYSIS_EMAILS", "").lower().replace(",", " ").split() if x]
    if not lst:
        return True
    return any(email == x or (x.startswith("@") and email.endswith(x)) for x in lst)


def host_of(request):
    # as canonical_host in app.py: the proxy's forwarded host first. A forged header can only
    # pick another of our own allowed hosts, since the token's aud must match it.
    h = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.hostname or ""
    h = h.split(",")[0].strip().lower()
    return h[1:].split("]")[0] if h.startswith("[") else h.split(":")[0]


def user(request):
    """The signed-in person on this request, or None. Checks the analysis permission too."""
    host = host_of(request)
    dev = os.environ.get("XAUTH_DEV_EMAIL", "").strip().lower()
    # the local stand-in only on a local run: never on xhostd, and only for a request that
    # really comes from this machine, whatever its Host header says (security review L3)
    peer = request.client.host if request.client else ""
    if dev and host in LOCAL and peer in ("127.0.0.1", "::1", "localhost") and not os.environ.get("XHOSTD_HOSTNAME"):
        u = {"email": dev, "name": "בדיקה מקומית", "iat": None}
    else:
        u = verify(request.cookies.get(COOKIE), host)
    if u and not permitted(u["email"]):
        u = dict(u, denied=True)
    return u


def login_url(return_to="/analysis"):
    return "/xhost-auth/login?return_to=" + urllib.parse.quote(return_to, safe="/")


def logout_url(return_to="/"):
    return "/xhost-auth/logout?return_to=" + urllib.parse.quote(return_to, safe="/")
