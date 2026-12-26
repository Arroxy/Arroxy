# Puts the share (arroxy_share.py) into gallery-dl's own download loop: what it
# reads passes through the share, in place of its own rate.  gallery-dl loads it
# from a folder of `extractor.module-sources`; it adds no extractor.  Checked
# against gallery-dl 1.32.23's `downloader/http.py`.

import pathlib
import sys

from gallery_dl.downloader.http import HttpDownloader

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
try:
    from arroxy_share import share
finally:
    del sys.path[0]

if share is not None:
    _receive_rate = HttpDownloader._receive_rate
    _receive = HttpDownloader.receive

    def _shared(content):
        for data in content:
            share.take(len(data))
            yield data

    def receive_rate(self, fp, content, *args, **kwargs):
        rate, self.rate = self.rate, None
        try:
            return _receive_rate(self, fp, _shared(content), *args, **kwargs)
        finally:
            self.rate = rate

    def receive(self, fp, content, *args, **kwargs):
        return _receive(self, fp, _shared(content), *args, **kwargs)

    HttpDownloader._receive_rate = receive_rate
    HttpDownloader.receive = receive
