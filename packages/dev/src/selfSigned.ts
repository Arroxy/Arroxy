/**
 * A self-signed certificate for 127.0.0.1 and its key, for a test's own HTTPS
 * server, valid until 2126, no authority's: made once with `openssl req -x509
 * -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 36500 -subj
 * /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1`.
 */
export const selfSigned = {
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgg2DJ+yKGPWb2I7rJ
WsIKueOlzWlXb+4PvZ2lzxInBnihRANCAARyXRcG/2ekG0IJSDcFF1p1+ZQJ2kW7
Uzu206unHUzeouHRlseKW2tNtNHuR05DDQakakyic8o77b7A5XSIqCgp
-----END PRIVATE KEY-----
`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBbzCCARWgAwIBAgIUIQNIkys7nGXzv5GuWZoE8CJBrWswCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJMTI3LjAuMC4xMCAXDTI2MTIwMzIwMTkzMVoYDzIxMjYxMTA5
MjAxOTMxWjAUMRIwEAYDVQQDDAkxMjcuMC4wLjEwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAARyXRcG/2ekG0IJSDcFF1p1+ZQJ2kW7Uzu206unHUzeouHRlseKW2tN
tNHuR05DDQakakyic8o77b7A5XSIqCgpo0MwQTAdBgNVHQ4EFgQUNwfcFA7cRZ5S
6yC485v4/jqYPYkwDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREECDAGhwR/AAABMAoG
CCqGSM49BAMCA0gAMEUCIAkhXpTAha8QIGvOIlIUIoeBymsXfEueTPDVgkv7BNI6
AiEA0OydDitR7THx77RqiAxPPf9ZHgcY9swyq9I+2j6Pkm4=
-----END CERTIFICATE-----
`,
};
