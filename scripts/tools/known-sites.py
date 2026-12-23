#!/usr/bin/env python3
"""Writes packages/core/src/known-sites.json: the domains yt-dlp or gallery-dl names
in an extractor of its own, the only sites without a rule that a feedback report
names by itself (packages/core/src/recentDownloads.ts). The collector of the usage
reports names sites from a copy of the same list, so a site reads the same in both.
After a change here, copy the list to the collector too, no later than the release
that ships it.

    python3 -I scripts/tools/known-sites.py <yt-dlp checkout> <gallery-dl checkout> [--shrink]

Refresh it now and then, from checkouts of the two at the versions pins.json and
sources.json name. A list left behind is safe: a new site reads "another site".

It only reads their files and runs none of their code. From yt-dlp, it takes each
extractor's own test links that the extractor's address pattern matches, and of a
link's host only what the pattern spells out: change a label of the host, and the
pattern no longer matches. So `customer.panopto.com` gives `panopto.com`, and a
page on somebody's own site that a pattern takes from any host gives nothing.
Extractors that spell out other people's servers (`OTHERS`) are left out, and a
few big sites whose pattern the extractor's code makes are written here (`MADE`).
From gallery-dl, it takes the hosts its list of supported sites links. `ALSO` adds
the public sites neither names.

Each host is written with every shorter form of two labels or more, less `www.`,
since only the core knows which of them is a link's main domain.

It stops when a tenth of the names on the committed list would go, which is what
sources that changed shape look like; `--shrink` says that is right.
"""

import ast
import json
import pathlib
import re
import subprocess
import sys
import warnings
from urllib.parse import urlsplit

warnings.simplefilter("ignore")
# Extractors of any site's page, whose tests are other people's sites.
ANY_SITE = {"generic.py", "genericembeds.py", "commonmistakes.py", "common.py", "extractors.py"}
# Extractors of a program anyone runs, whose patterns list the servers of the
# people, clubs and schools that run it.
OTHERS = {"peertube.py", "opencast.py", "screen9.py"}
# Sites of an extractor whose pattern its code makes, which `text` can't read.
MADE = {
    "brightcove.com",
    "gq.com",
    "hclips.com",
    "pbs.org",
    "tbs.com",
    "teachable.com",
    "tntdrama.com",
    "trutv.com",
    "txxx.com",
    "vanityfair.com",
    "vg.no",
    "wired.com",
    "zattoo.com",
}
# Public sites neither downloader names, which yt-dlp opens as it opens any page.
# Added by hand, one at a time. Only a public site anyone can open goes here: never
# one a person or a company runs for itself, and never one learned from a person's
# report, unless it is plainly public.
ALSO = {
    "moewalls.com",
}
HOST = re.compile(r"^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$")


class Unknown(Exception):
    pass


def text(node, names):
    """The string an expression of constants and known names makes."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return text(node.left, names) + text(node.right, names)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mod):
        right = node.right
        parts = right.elts if isinstance(right, ast.Tuple) else [right]
        try:
            return text(node.left, names) % tuple(text(p, names) for p in parts)
        except (TypeError, ValueError) as e:
            raise Unknown from e
    if isinstance(node, ast.JoinedStr):
        return "".join(
            text(v.value if isinstance(v, ast.FormattedValue) else v, names) for v in node.values
        )
    if isinstance(node, ast.Name) and isinstance(names.get(node.id), str):
        return names[node.id]
    if isinstance(node, ast.Attribute) and isinstance(names.get(node.attr), str):
        return names[node.attr]
    raise Unknown


def assigned(body, names):
    """Each name a body assigns, as its expression; the strings among them go into `names`."""
    found = {}
    for s in body:
        if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Name):
            found[s.targets[0].id] = s.value
            try:
                names[s.targets[0].id] = text(s.value, names)
            except Unknown:
                pass
    return found


def links(node):
    """The `url` of each test a `_TESTS` or `_TEST` holds."""
    for d in ast.walk(node):
        if isinstance(d, ast.Dict):
            for k, v in zip(d.keys, d.values):
                if isinstance(k, ast.Constant) and k.value == "url" and isinstance(v, ast.Constant):
                    yield str(v.value)


def named(pattern, link):
    """The part of the link's host the pattern spells out, or nothing."""
    host = (urlsplit(link).hostname or "").lower()
    if not HOST.match(host) or not pattern.match(link):
        return None
    labels = host.split(".")
    for i in range(len(labels)):
        # With and without a digit: a pattern may take any letters there.
        others = [".".join([*labels[:i], x + labels[i], *labels[i + 1 :]]) for x in ("zq9x", "zqx")]
        if not any(pattern.match(link.replace(host, o, 1)) for o in others):
            return ".".join(labels[i:])
    return None


def ytdlp(root):
    sites, unread = set(), []
    for file in sorted((root / "yt_dlp" / "extractor").rglob("*.py")):
        if file.name in ANY_SITE | OTHERS:
            continue
        tree = ast.parse(file.read_text("utf8"))
        top = {}
        assigned(tree.body, top)
        inherited = {}
        for c in (n for n in tree.body if isinstance(n, ast.ClassDef)):
            names = dict(top)
            for b in c.bases:
                if isinstance(b, ast.Name):
                    names.update(inherited.get(b.id, {}))
            own = assigned(c.body, names)
            inherited[c.name] = names
            tests = own.get("_TESTS") or own.get("_TEST")
            if "_VALID_URL" not in own or tests is None:
                continue
            value = own["_VALID_URL"]
            try:
                patterns = [
                    re.compile(text(p, names))
                    for p in (value.elts if isinstance(value, (ast.List, ast.Tuple)) else [value])
                ]
            except (Unknown, re.error):
                unread.append(c.name)
                continue
            for link in links(tests):
                for p in patterns:
                    if (n := named(p, link)) is not None:
                        sites.add(n)
    return sites, unread


def gallerydl(root):
    page = (root / "docs" / "supportedsites.md").read_text("utf8")
    # A site's cell holds each of its addresses, a line break between them.
    cells = re.findall(r"<td>(https?://.*?)</td>", page, re.DOTALL)
    hosts = {(urlsplit(u).hostname or "").lower() for c in cells for u in re.findall(r"https?://[^<\s]+", c)}
    return {h for h in hosts if HOST.match(h)}


def forms(hosts):
    every = {h.split(".", i)[i] for h in hosts for i in range(h.count("."))}
    return {h for h in every if not h.startswith("www.")}


def commit(root):
    return subprocess.run(
        ["git", "-C", root, "rev-parse", "HEAD"], check=True, capture_output=True, text=True
    ).stdout.strip()


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--shrink"]
    if len(args) != 2:
        sys.exit(__doc__)
    y, unread = ytdlp(pathlib.Path(args[0]))
    g = gallerydl(pathlib.Path(args[1]))
    sites = sorted(forms(y | g | MADE | ALSO))
    out = pathlib.Path(__file__).resolve().parents[2] / "packages" / "core" / "src" / "known-sites.json"
    before = json.loads(out.read_text("utf8"))["sites"] if out.exists() else []
    gone = sorted(set(before) - set(sites))
    new = sorted(set(sites) - set(before))
    if len(gone) * 10 > len(before) and "--shrink" not in sys.argv:
        sys.exit(f"{len(gone)} of {len(before)} names would go: did the sources change shape? {', '.join(gone[:20])}...")
    listed = {"yt-dlp": commit(args[0]), "gallery-dl": commit(args[1]), "sites": sites}
    out.write_text(json.dumps(listed, indent=1) + "\n", "utf8")
    print(f"{len(sites)} names: {len(y)} hosts from yt-dlp, {len(g)} from gallery-dl")
    print(f"gone since the last list: {', '.join(gone) or 'none'}")
    print(f"new since the last list: {', '.join(new) or 'none'}")
    print(f"yt-dlp extractors whose pattern is made by code, left out but for MADE: {', '.join(unread)}")
