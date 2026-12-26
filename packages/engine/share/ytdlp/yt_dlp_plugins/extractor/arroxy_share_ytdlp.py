# Puts the share (arroxy_share.py) in the place of yt-dlp's own `slow_down`,
# which every downloader it runs itself calls after each block.  yt-dlp loads
# it as an extractor plugin; it adds no extractor.  Checked against yt-dlp
# 2026.12.12's `downloader/common.py`; one that calls it otherwise keeps its
# own limit.

import pathlib
import sys
import threading

from yt_dlp.downloader.common import FileDownloader

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[3]))
try:
    from arroxy_share import share
finally:
    del sys.path[0]

if share is not None:
    _slow_down = FileDownloader.slow_down
    _block_size = FileDownloader.best_block_size
    _here = threading.local()

    def slow_down(self, *args, **kwargs):
        try:
            start, _now, count = args
            # A connection's count starts anew with its own start, and one
            # downloader serves many threads.
            key = (id(self), start)
            before = _here.count if getattr(_here, 'key', None) == key else 0
            _here.key, _here.count = key, count
            share.take(count - before)
        except Exception:
            FileDownloader.slow_down = _slow_down
            return _slow_down(self, *args, **kwargs)

    # yt-dlp's own grows a block to 4 MB, which would hold a slow share still
    # for minutes.
    def best_block_size(*args, **kwargs):
        size = _block_size(*args, **kwargs)
        try:
            return share.block(size)
        except Exception:
            return size

    FileDownloader.slow_down = slow_down
    FileDownloader.best_block_size = staticmethod(best_block_size)
