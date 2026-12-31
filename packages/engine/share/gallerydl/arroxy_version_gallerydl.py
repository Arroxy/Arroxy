# Keeps gallery-dl from joining two versions of a file.  It goes on from a
# `.part` by its length alone; here what the site says of the file is noted as
# its first bytes are written, and compared with what it says as the rest is
# asked for, in the very answer the rest comes in, so a site that serves
# gallery-dl alone is covered too.  Of a file that changed, what is kept is
# emptied and the whole asked for.  gallery-dl loads this from a folder of
# `extractor.module-sources`; it adds no extractor.  Checked against gallery-dl
# 1.32.23's `downloader/http.py` and `path.py`.
#
# What tells two versions apart is what Arroxy's own comparison goes by
# (packages/engine/src/sameFile.ts): the size; the tag, else the date, which
# belong to the address that gave them; and the last stretch kept, which is
# asked for again with the rest.
#
# ARROXY_VERSIONS names the notes' file, in the work folder: by each `.part`'s
# name, what `_said` gives.  packages/engine-gallerydl/src/gallerydl.ts reads
# from it which files are guarded so.

import email.utils
import itertools
import json
import os
import re
import sys
import time

from gallery_dl.downloader.http import HttpDownloader

_FILE = os.environ.get('ARROXY_VERSIONS')
_STRETCH = 64 * 1024
_NOW = 60  # seconds; a date this close to the answer's own is the answer's


# Windows refuses a file another program holds, as antivirus does for a moment.
# One held longer fails the download, to be tried again (`classifyLog`): without
# its note, a file joined from two versions would pass.
def _patiently(act):
    for _ in range(20):
        try:
            return act()
        except FileNotFoundError:
            raise
        except OSError:
            time.sleep(0.25)
    try:
        return act()
    except OSError as e:
        sys.stderr.write(f'\n[arroxy:version] held: {e}\n')
        sys.stderr.flush()
        raise


def _read():
    def act():
        with open(_FILE, encoding='utf-8') as f:
            return f.read()
    try:
        notes = json.loads(_patiently(act))
    except (FileNotFoundError, ValueError):
        return {}
    return notes if isinstance(notes, dict) else {}


# Renamed into place, so a stop midway leaves the notes before.
def _note(name, said):
    notes = _read()
    notes[name] = said

    def act():
        with open(_FILE + '.new', 'w', encoding='utf-8') as f:
            json.dump(notes, f)
        os.replace(_FILE + '.new', _FILE)
    _patiently(act)


def _seconds(date):
    try:
        return email.utils.parsedate_to_datetime(date).timestamp()
    except (TypeError, ValueError):
        return None


# What an answer says of its file's version, and the address that said it.
def _said(response):
    headers = response.headers
    said = {'at': re.sub(r'[?#].*', '', response.url or '', flags=re.S)}
    if headers.get('Content-Encoding', 'identity').strip() not in ('', 'identity'):
        said['packed'] = True  # no length or byte of it is the file's
        return said
    if response.status_code == 200:
        size = headers.get('Content-Length', '')
    else:
        size = headers.get('Content-Range', '').rpartition('/')[2]
    if size.isdigit():
        said['size'] = size
    if headers.get('ETag'):
        said['tag'] = headers['ETag']
    date = headers.get('Last-Modified')
    changed, now = _seconds(date), _seconds(headers.get('Date'))
    if date and (changed is None or now is None or now - changed >= _NOW):
        said['date'] = date
    return said


def _differ(a, b):
    return a is not None and b is not None and a != b


# Whether the tag, else the date, of two answers is one version's; None where
# they can't tell.
def _same(then, now):
    for word in ('tag', 'date'):
        if word in then and word in now:
            if then[word] == now[word]:
                return True
            return False if then.get('at') == now.get('at') else None
    return None


# gallery-dl's session for one file.
class _Session:
    def __init__(self, session, pathfmt):
        self._session = session
        self._pathfmt = pathfmt
        self.said = {}  # by the answer whose bytes gallery-dl writes next

    def __getattr__(self, name):
        return getattr(self._session, name)

    def request(self, method, url, **kwargs):
        headers = dict(kwargs.get('headers') or {})
        part = self._pathfmt.temppath
        size = os.path.getsize(part) if 'Range' in headers else 0

        def ask(first, last=''):
            return self._session.request(method, url, **{
                **kwargs, 'headers': {**headers, 'Range': f'bytes={first}-{last}'}})

        if size > 0:
            response = self._rest(ask, part, size)
            if response is not None:
                return response
            # Emptied first, so that nothing can go on from it, whatever comes.
            _patiently(lambda: open(part, 'wb').close())
            del headers['Range']
            kwargs['headers'] = headers
        response = self._session.request(method, url, **kwargs)
        self.said = _said(response)
        return response

    # The answer gallery-dl goes on by, its body from the end of what is kept,
    # or None where the file changed.  The rest is asked for from a stretch
    # before that end, so that one answer shows both its words and its bytes: an
    # address may serve a single request.
    def _rest(self, ask, part, size):
        start = max(0, size - _STRETCH)
        response = ask(start)
        if response.status_code == 200:  # the whole file, written from its start
            self.said = _said(response)
            return response
        if response.status_code not in (206, 416):
            return response  # it says nothing of the file
        name = os.path.basename(part)
        noted = _read().get(name)
        then, now = noted or {}, _said(response)
        same = _same(then, now)
        # Of two words at one address the bytes decide too: servers may each
        # give their own.
        if (response.status_code == 416 or 'packed' in then or 'packed' in now
                or _differ(then.get('size'), now.get('size'))
                or int(now.get('size', size)) < size
                or not response.headers.get('Content-Range', '').startswith(f'bytes {start}-')):
            response.close()
            return None

        def read():
            with open(part, 'rb') as f:
                f.seek(start)
                return f.read(size - start)
        kept, got = _patiently(read), b''
        body = response.iter_content(16384)
        for chunk in body:
            got += chunk
            if len(got) >= len(kept):
                break
        if got[:len(kept)] != kept[:len(got)] or (same is False and _steady(ask, then, now)):
            response.close()
            return None
        last = re.match(r'bytes \d+-(\d+)/(\d+)$', response.headers['Content-Range'])
        cut = last is not None and int(last[1]) + 1 < int(last[2])
        if len(got) < len(kept) or cut:
            # A site that gives only so much at a time is asked as gallery-dl
            # does, since the stretch took from what it gives.
            response.close()
            response = ask(size)
        else:
            left = itertools.chain([got[len(kept):]], body)
            response.iter_content = lambda *_, **__: left
        if noted is None and response.status_code == 206:
            _note(name, now)
        return response


# Whether another word than `then`'s is really another version's: a site that
# gives the noted word again, or a third, gives a word of its servers'.
def _steady(ask, then, now):
    for _ in range(3):
        again = ask(0, 0)
        again.close()
        if again.status_code not in (200, 206):
            return True
        said = _said(again)
        if _same(then, said) is True or _same(now, said) is not True:
            return False
    return True


if _FILE:
    _download = HttpDownloader._download_impl

    def _download_impl(self, url, pathfmt):
        session, opens = self.session, pathfmt.open
        self.session = watched = _Session(session, pathfmt)

        # Noted once the old bytes are gone, and before the first new one.
        def open_(mode='wb'):
            fp = opens(mode)
            if 'w' in mode:
                _note(os.path.basename(pathfmt.temppath), watched.said)
            return fp

        pathfmt.open = open_
        try:
            return _download(self, url, pathfmt)
        finally:
            self.session = session
            del pathfmt.open

    HttpDownloader._download_impl = _download_impl
