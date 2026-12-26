"""A download's share of the speed limit, which may change while its tool runs.

Arroxy's add-on to yt-dlp and gallery-dl, shipped inside both.  The file
ARROXY_SHARE names holds the share in bytes a second, or `-` for none, then a
`.`; Arroxy writes it over whenever the share changes.  Once a second, while
data comes, a line on stderr says how much came since the last one and whether
any of it had to wait (packages/engine/src/share.ts reads it).

One budget holds for the whole process, however many connections it has.
"""

import json
import os
import sys
import threading
import time

READ = 0.5  # seconds between two looks at the file
REPORT = 1.0  # seconds between two reports
STEP = 0.25  # the longest sleep at a time, so a stop is quick
SAVED = 1.0  # the most seconds' worth saved up, or owed after a new share
LEAST = 65536  # what one block may always owe, in bytes


class Share:
    """Raises where the file says nothing yet, so the tool keeps its own limit."""

    def __init__(self, path):
        self._path = path
        self._lock = threading.Lock()
        self._at = self._read_at = self._said_at = time.monotonic()
        self._spent = self._allowed = 0.0
        self._came = 0
        self._waited = False
        self.rate = self._read()

    def _read(self):
        with open(self._path, encoding='ascii') as f:
            rate, end = f.read(64).split()
        # Without its end mark it is only half written.
        if end != '.':
            raise ValueError(end)
        return None if rate == '-' else max(1, int(rate))

    # Brings the budget up to now, and answers the report that is due, if any.
    # Under the lock.
    def _turn(self):
        now = time.monotonic()
        passed, self._at = max(0.0, now - self._at), now
        if self.rate is not None:
            self._allowed = min(
                self._allowed + self.rate * passed, self._spent + self.rate * SAVED)
        if now - self._read_at >= READ:
            self._read_at = now
            try:
                rate = self._read()
            except (OSError, ValueError):
                rate = self.rate
            if rate != self.rate:
                self.rate = rate
                # What was owed at the old share would take ages at a lower one.
                if rate is not None:
                    self._allowed = max(
                        self._allowed, self._spent - max(rate * SAVED, LEAST))
        if self.rate is None:
            self._allowed = self._spent
        if now - self._said_at < REPORT:
            return None
        self._said_at = now
        report = {'bytes': self._came, 'waited': self._waited}
        self._came, self._waited = 0, False
        return report

    @staticmethod
    def _say(report):
        if report is not None:
            # On a line of its own, whatever the tool left unfinished before it.
            sys.stderr.write('\n[arroxy:share] ' + json.dumps(report) + '\n')
            sys.stderr.flush()

    def take(self, n):
        """Counts `n` bytes that came, and waits until they are within the share."""
        with self._lock:
            report = self._turn()
            self._came += n
            if self.rate is not None:
                self._spent += min(n, max(self.rate * SAVED, LEAST))
            mine = self._spent
        while True:
            self._say(report)
            with self._lock:
                report = self._turn()
                short, rate = mine - self._allowed, self.rate
                if rate is None or short <= 0:
                    break
                self._waited = True
            time.sleep(min(STEP, short / rate))
        self._say(report)

    def block(self, size):
        """The most to read at once: a block is only slowed once it is here."""
        rate = self.rate
        return size if rate is None else max(1024, min(size, rate // 8))


try:
    share = Share(os.environ['ARROXY_SHARE'])
except (KeyError, OSError, ValueError):
    share = None
