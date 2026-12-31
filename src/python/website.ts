/**
 * The tool that is there from the start. It is an ordinary one, which the person can read, change
 * and delete. It opens only addresses on the internet, checked after every redirect, so that
 * nobody can use it to reach the computer that runs it or its network.
 */
export const website = {
  name: 'read_website',
  effect: 'read',
  code: String.raw`import gzip, http.client, io, ipaddress, re, socket, ssl, time
from html.parser import HTMLParser
from urllib.parse import quote, urlencode, urljoin, urlsplit, urlunsplit

SECONDS = 20
MOST_BYTES = 5_000_000
MOST_TEXT = 40_000
PORTS = {"http": 80, "https": 443}
# Runs the JavaScript of a page, where it is installed. It opens only public addresses too.
BROWSER = ("netro-browser", 6032)
# Addresses in these can lead to a private one.
WRAPPED = [ipaddress.ip_network(one) for one in ("64:ff9b::/96", "2002::/16", "2001::/32")]


def is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%")[0])
    ip = getattr(ip, "ipv4_mapped", None) or ip
    if ip.version == 6 and any(ip in one for one in WRAPPED):
        return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def public_places(host: str, port: int) -> list:
    """Only for a site whose every address is on the internet, never this network."""
    try:
        places = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        raise ValueError(f"There is no website called {host}.") from None
    if not places or not all(is_public(place[4][0]) for place in places):
        raise ValueError("That address is not on the public internet, so it is not opened.")
    return places


def connect(host: str, port: int, secure: bool, until: float) -> socket.socket:
    problem = None
    for family, kind, protocol, _, place in public_places(host, port):
        plain = socket.socket(family, kind, protocol)
        try:
            plain.settimeout(max(0.1, min(10, until - time.monotonic())))
            # The address that was checked, so that the name cannot change in between.
            plain.connect(place)
            if not secure:
                return plain
            return ssl.create_default_context().wrap_socket(plain, server_hostname=host)
        except OSError as error:
            plain.close()
            # Without IPv6 here, its addresses fail in a way that says nothing about the website.
            if problem is None or family == socket.AF_INET:
                problem = error
    raise ValueError(f"{host} could not be reached: {problem}")


def fetch(url: str) -> tuple:
    until = time.monotonic() + SECONDS
    for _ in range(6):
        parts = urlsplit(url)
        host = parts.hostname
        if parts.scheme not in PORTS or not host:
            raise ValueError("Give the address of a website, such as https://example.com.")
        port = parts.port or PORTS[parts.scheme]
        if port != PORTS[parts.scheme]:
            raise ValueError("Only websites at the usual ports are opened.")
        name = host if ":" in host else host.encode("idna").decode()
        link = http.client.HTTPConnection(name, port)
        link.sock = connect(name, port, parts.scheme == "https", until)
        try:
            safe = "/%:@!$&'()*+,;=~-._"
            path = quote(parts.path or "/", safe=safe)
            if parts.query:
                path += "?" + quote(parts.query, safe=safe + "?[]")
            link.request("GET", path, headers={
                "User-Agent": "Mozilla/5.0 (compatible; website reader)",
                "Accept": "text/html,text/plain;q=0.9,*/*;q=0.5",
                "Accept-Encoding": "gzip",
            })
            answer = link.getresponse()
            if answer.status in (301, 302, 303, 307, 308) and answer.getheader("Location"):
                url = urljoin(url, answer.getheader("Location"))
                continue
            if answer.status >= 400:
                raise ValueError(f"The website answered with {answer.status} {answer.reason}.")
            body = b""
            while len(body) < MOST_BYTES:
                left = until - time.monotonic()
                if left <= 0:
                    raise ValueError("The website took too long.")
                if link.sock:
                    link.sock.settimeout(left)
                piece = answer.read1(65_536)
                if not piece:
                    break
                body += piece
            if answer.getheader("Content-Encoding", "").lower() == "gzip":
                try:
                    with gzip.GzipFile(fileobj=io.BytesIO(body)) as packed:
                        body = packed.read(MOST_BYTES)
                except EOFError:
                    raise ValueError("The page is too big.") from None
            return urlunsplit(urlsplit(url)._replace(fragment="")), answer.headers, body
        except (OSError, http.client.HTTPException) as error:
            raise ValueError(f"{host} could not be read: {error}") from None
        finally:
            link.close()
    raise ValueError("The website keeps sending to another address.")


def decode(headers, body: bytes) -> str:
    said = headers.get_content_charset()
    if not said:
        found = re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", body[:4096], re.I)
        said = found.group(1).decode() if found else "utf-8"
    try:
        return body.decode(said, "replace")
    except LookupError:
        return body.decode("utf-8", "replace")


class Reader(HTMLParser):
    """Keeps what a page says, and leaves out menus, forms and code."""

    NEVER = {"script", "style", "noscript", "template", "svg", "iframe", "select", "button", "dialog"}
    AROUND = {"nav", "footer", "aside", "header", "form"}
    MAIN = {"main", "article"}
    EMPTY = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
    INLINE = {"a", "abbr", "b", "bdi", "cite", "code", "em", "font", "i", "kbd", "mark", "q", "s", "small",
              "span", "strong", "sub", "sup", "time", "u", "img", "wbr", "label", "data", "var", "samp"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title, self.about = "", ""
        self.open = []
        self.line, self.lines, self.row = "", [], 0

    def handle_starttag(self, tag, attrs):
        given = dict(attrs)
        if tag == "meta" and (given.get("name") or given.get("property")) in ("description", "og:description"):
            self.about = self.about or (given.get("content") or "").strip()
        if tag not in self.INLINE:
            self.end_line()
        if tag == "tr":
            self.row += 1
        if tag not in self.EMPTY:
            style = (given.get("style") or "").replace(" ", "").lower()
            hidden = "hidden" in given or given.get("aria-hidden") == "true" or "display:none" in style
            self.open.append((tag, hidden))

    def handle_endtag(self, tag):
        if tag not in self.INLINE:
            self.end_line()
        for at in range(len(self.open) - 1, -1, -1):
            if self.open[at][0] == tag:
                del self.open[at:]
                break

    def handle_data(self, data):
        tags = [tag for tag, _ in self.open]
        if "title" in tags and "svg" not in tags:
            self.title += data
        elif "pre" in tags:
            for number, part in enumerate(data.split("\n")):
                if number:
                    self.end_line()
                self.line += part
        else:
            data = re.sub(r"\s+", " ", data)
            self.line += data.lstrip() if self.line == "" or self.line.endswith(" ") else data

    def end_line(self):
        line, self.line = self.line.rstrip(), ""
        tags = [tag for tag, _ in self.open]
        if not line.strip() or self.NEVER.intersection(tags) or any(hidden for _, hidden in self.open):
            return
        in_main = bool(self.MAIN.intersection(tags))
        around = bool(self.AROUND.intersection(tags)) and not (
            in_main and not {"nav", "footer", "aside", "form"}.intersection(tags)
        )
        kind = next((tag for tag in reversed(tags) if tag in ("li", "td", "th", "pre") or re.fullmatch("h[1-6]", tag)), "")
        if kind.startswith("h") and kind[1:].isdigit():
            line = "\n" + "#" * int(kind[1]) + " " + line
        elif kind == "li":
            line = "- " + line
        self.lines.append((line, in_main, around, f"row {self.row}" if kind in ("td", "th") else kind))

    def text(self) -> str:
        self.end_line()
        for keep in (
            lambda main, around: main and not around,
            lambda main, around: not around,
            lambda main, around: True,
        ):
            found = [one for one in self.lines if keep(one[1], one[2])]
            # A page can have a main part that says next to nothing.
            if sum(len(one[0]) for one in found) >= 200:
                break
        out = ""
        before = ""
        for line, _, _, kind in found:
            if kind.startswith("row"):
                gap = " | " if kind == before else "\n" if before.startswith("row") else "\n\n"
            else:
                gap = "\n" if kind and kind == before else "\n\n"
            out += gap + line
            before = kind
        return re.sub(r"\n{3,}", "\n\n", out).strip()


def read(page: str) -> tuple:
    reader = Reader()
    reader.feed(page)
    reader.close()
    return " ".join(reader.title.split()), reader.about, reader.text()


def after_javascript(url: str) -> str:
    link = http.client.HTTPConnection(*BROWSER, timeout=25)
    try:
        link.request("GET", "/page?" + urlencode({"url": url}))
        answer = link.getresponse()
        page = answer.read(MOST_BYTES).decode("utf-8", "replace")
    except (OSError, http.client.HTTPException):
        raise ValueError("There is no browser here that could run the JavaScript of the page.") from None
    finally:
        link.close()
    if answer.status != 200:
        raise ValueError(page)
    return page


def run(url: str, start: int = 0, javascript: bool = False) -> str:
    """Opens a website and gives back its important content as plain text, without menus, forms and
    code. Give the full address. A long page ends with the "start" to use for the next part. A page
    that is nearly empty without its JavaScript is opened again with it. Set "javascript" to do so
    for any page, when something is missing."""
    if "://" not in url:
        url = "https://" + url
    url, headers, body = fetch(url.strip())
    kind = headers.get_content_type()
    title = about = problem = ""
    if kind in ("text/html", "application/xhtml+xml"):
        page = decode(headers, body)
        title, about, text = read(page)
        if javascript or (len(text) < 500 and "<script" in page.lower()):
            try:
                found = read(after_javascript(url))
                if javascript or len(found[2]) > len(text):
                    title, about, text = found
            except ValueError as error:
                if javascript:
                    raise
                problem = f" {error}"
    elif kind.startswith("text/") or kind.endswith(("json", "xml")):
        text = decode(headers, body).strip()
    else:
        raise ValueError(f"That is not a page with text. It is {kind}.")
    if not text:
        text = "The page has no text." + problem
    part = text[start : start + MOST_TEXT]
    lines = [line for line in (title, url, about) if line] if start == 0 else [url]
    if start + MOST_TEXT < len(text):
        part += f"\n\n[There is more. Use start={start + MOST_TEXT} for the next part.]"
    return "\n".join(lines) + "\n\n" + part
`,
} as const;

/** What `website.code` was in older versions, as SHA-256. Who still has it as it was gets the new one. */
export const olderWebsites = [
  '1ccab3b49756dae1aea2ae44be77c4377be5687fc138a991e051355846b9500e',
  '3d577f9c4c4b5ad4c1d87b237e5f643b70806961513522717f8be0f940e6ce96',
];
