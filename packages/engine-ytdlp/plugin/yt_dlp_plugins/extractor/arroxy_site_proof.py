# Arroxy's site-proof provider for yt-dlp, shipped inside the yt-dlp tool
# Arroxy mirrors (scripts/tools/build.ts) and loaded only by the runs whose
# attempt can make a proof (engine-ytdlp, ytdlp.ts).  When YouTube needs a PO
# token, yt-dlp asks this provider, which asks Arroxy: one line on stderr,
# `[arroxy:site-proof] {"id": n, "binding": "..."}`, answered by one line on
# stdin, `{"id": n, "proof": "..."}`, with no `proof` when Arroxy has none.
# yt-dlp alone decides which client and context need one and what it is
# bound to; Arroxy makes it.
#
# Checked against yt-dlp 2026.11.23's `yt_dlp.extractor.youtube.pot`.

import json
import sys
import threading

from yt_dlp.extractor.youtube.pot.provider import (
    PoTokenContext,
    PoTokenProvider,
    PoTokenProviderError,
    PoTokenProviderRejectedRequest,
    PoTokenResponse,
    register_provider,
)
from yt_dlp.extractor.youtube.pot.utils import WEBPO_CLIENTS, get_webpo_content_binding

_asking = threading.Lock()
_last_id = 0


@register_provider
class ArroxySiteProofPTP(PoTokenProvider):
    PROVIDER_VERSION = '1'
    BUG_REPORT_LOCATION = 'Arroxy'
    _SUPPORTED_CLIENTS = WEBPO_CLIENTS
    _SUPPORTED_CONTEXTS = (PoTokenContext.GVS, PoTokenContext.PLAYER, PoTokenContext.SUBS)
    # Its requests are Arroxy's, on the run's own route.
    _SUPPORTED_EXTERNAL_REQUEST_FEATURES = None

    def is_available(self):
        return True

    def _real_request_pot(self, request):
        global _last_id
        binding, _ = get_webpo_content_binding(request)
        if not binding:
            raise PoTokenProviderRejectedRequest('no content binding')
        with _asking:
            _last_id += 1
            ask = {'id': _last_id, 'binding': binding}
            sys.stderr.write('[arroxy:site-proof] ' + json.dumps(ask) + '\n')
            sys.stderr.flush()
            line = sys.stdin.readline()
        try:
            proof = json.loads(line).get('proof') if line else None
        except ValueError:
            proof = None
        if not proof:
            raise PoTokenProviderError('Arroxy has no site proof', expected=True)
        return PoTokenResponse(po_token=proof)
