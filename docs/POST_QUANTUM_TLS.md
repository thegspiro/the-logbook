# Post-quantum TLS for the browser connection

A large enough quantum computer would break the public-key cryptography that
TLS uses to agree on a session key (RSA and elliptic-curve Diffie–Hellman). One
does not exist yet, but traffic can be **recorded now and decrypted later**, so
records that must stay confidential for years — member records, medical
screening results — are exposed today by any connection that negotiates a
classical key exchange.

The fix is **hybrid post-quantum key exchange**: `X25519MLKEM768`, which
combines the classical X25519 exchange with NIST's ML-KEM (FIPS 203). The
connection is safe if either half holds. It exists only in TLS 1.3, and both
ends must support it; a client that does not falls back to a classical group.
Current Chrome, Edge, Firefox and Safari offer it by default.

This page covers the browser-facing connection only. What else is and is not
affected is at the end.

## Which hop is yours

TLS to the browser ends wherever your deployment terminates HTTPS. That is the
place that needs post-quantum key exchange:

| Deployment                                        | Who terminates TLS                 | What to do                                            |
| ------------------------------------------------- | ---------------------------------- | ----------------------------------------------------- |
| Cloudflare Tunnel (`cloudflared`)                 | Cloudflare                         | [Check the tunnel uses QUIC](#cloudflare-tunnel)      |
| Cloudflare proxy (orange cloud) to your own HTTPS | Cloudflare, then your proxy        | The proxy below that receives Cloudflare's connection |
| Bundled nginx container (`--profile production`)  | `infrastructure/nginx/docker.conf` | Nothing — [on by default](#bundled-nginx-container)   |
| nginx installed on the host (`setup-ssl.sh`)      | `infrastructure/nginx/nginx.conf`  | [Depends on the host's OpenSSL](#nginx-on-the-host)   |
| Swag, Nginx Proxy Manager or another proxy        | That proxy                         | [Same rule as the host](#another-reverse-proxy)       |
| AWS load balancer or CloudFront                   | AWS                                | [Choose a post-quantum policy](#aws)                  |

## Cloudflare Tunnel

Two hops are encrypted, and Cloudflare handles both:

- **Browser to Cloudflare.** Every site behind Cloudflare supports hybrid
  post-quantum key agreement over TLS 1.3. Nothing to set.
- **Cloudflare to `cloudflared`.** Post-quantum by default — **but only over
  QUIC.** Cloudflare's run-parameters documentation: "Post-quantum key
  agreements are not supported when using http2 protocol." The default
  `protocol: auto` tries QUIC and silently falls back to http2 when outbound
  UDP is blocked.

So check which protocol the tunnel connected with:

```sh
docker logs <cloudflared-container> 2>&1 | grep "Registered tunnel connection"
```

Each line carries a `protocol` field. It should read `quic`. If it reads
`http2`, outbound UDP is blocked — allow outbound UDP to Cloudflare (port 7844)
at the host firewall or router, then restart the container.

Keep the `cloudflared` image current; Cloudflare does not say which release
made post-quantum the default.

**Optional, strict:** setting `TUNNEL_POST_QUANTUM=true` on the container (the
`--post-quantum` flag) makes QUIC connections refuse any non-post-quantum key
agreement. Cloudflare does not document what happens when QUIC is unavailable
under this setting, so expect the tunnel to stay down rather than fall back to
http2. Turn it on only once the check above shows `quic`.

The hop from `cloudflared` to the web container is plain HTTP. If `cloudflared`
runs on the same host, that traffic never leaves it. If it runs on another
machine, that hop crosses your network unencrypted — a network-security
question rather than a quantum one, but worth knowing.

## Bundled nginx container

`infrastructure/nginx/docker.conf` offers the hybrid group first and the
classical groups after it:

```nginx
ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1:secp384r1;
```

`X25519MLKEM768` needs **OpenSSL 3.5 or later**, and an nginx linked against an
older OpenSSL refuses to start on the unknown group rather than ignoring it.
That is why the nginx image is pinned (next section). Check the configuration
before restarting:

```sh
docker compose --profile production run --rm --no-deps nginx nginx -t
```

## Keeping the nginx image current

`docker-compose.yml` and `frontend/Dockerfile` pin **`nginx:1.30-alpine`**,
nginx's stable line, which is built on Alpine 3.24 with OpenSSL 3.5.

- **Security fixes need no change here.** nginx republishes the `1.30-alpine`
  tag for each 1.30 patch release and each Alpine or OpenSSL security rebuild.
  Pick them up with `docker compose pull` (or a rebuild) and a restart.
- **Moving to the next line is a one-line change in each file.** nginx numbers
  stable lines even (1.30, 1.32) and mainline odd (1.31, 1.33), and supports a
  stable line for about a year. Dependabot proposes new lines for
  `frontend/Dockerfile`; close an odd-numbered proposal with
  `@dependabot ignore this minor version` and take the next even one. Apply an
  accepted bump to `docker-compose.yml` as well —
  `backend/tests/test_post_quantum_tls.py` fails until the two tags match.
- **Do not go back to a floating tag** (`nginx:alpine`, `stable-alpine`). It can
  move to a different Alpine and OpenSSL on any rebuild, unreviewed; the same
  test fails on one.

## nginx on the host

`infrastructure/nginx/nginx.conf` deliberately does **not** set the group: it
runs on the host's own OpenSSL, and Ubuntu 24.04 ships OpenSSL 3.0, on which
nginx would refuse to start. Check what nginx is linked against:

```sh
nginx -V 2>&1 | grep -o 'OpenSSL [0-9.]*'
```

If it reports 3.5 or later, add the `ssl_ecdh_curve` line above to the HTTPS
`server` block beside `ssl_protocols`, then `sudo nginx -t && sudo systemctl
reload nginx`. If it is older, leave it out; the connection stays classical
until the host's OpenSSL is upgraded.

## Another reverse proxy

Swag and Nginx Proxy Manager on Unraid are nginx builds of their own, so the
same rule applies inside their containers: run the `nginx -V` check there, and
add the `ssl_ecdh_curve` line to the proxy's TLS settings only if it reports
OpenSSL 3.5 or later. Other proxies (Caddy, Traefik, HAProxy) have their own
settings; consult their documentation for `X25519MLKEM768`.

## AWS

**Application Load Balancer.** AWS recommends the hybrid post-quantum policy
`ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09` (or
`ELBSecurityPolicy-TLS13-1-2-Res-FIPS-PQ-2025-09` where FIPS is required). It is
the default only for a listener created **in the console**; the AWS CLI,
CloudFormation and CDK default to `ELBSecurityPolicy-2016-08`, which is not
post-quantum. Set the policy explicitly on the HTTPS listener.

**CloudFront.** CloudFront supports `X25519MLKEM768` on TLS 1.3 viewer
connections. AWS's documentation does not say which viewer security policies
enable it, so confirm with a browser (below) after setup.

**Behind either,** the hop from AWS to the instance is inside your VPC. The
EC2 guides in `docs/deployment/aws.md` install nginx on the host; the
[host rule](#nginx-on-the-host) applies to it.

## Confirming it from a browser

In Chrome or Edge, open the site, then DevTools → **Security** → the
connection details. **Key exchange** should read `X25519MLKEM768`. Behind
Cloudflare, this shows the browser-to-Cloudflare hop only.

## What this does not cover

- **Data at rest is already safe.** Encrypted fields and files use AES-256-GCM
  with keys derived by PBKDF2 and HKDF over SHA-256; sessions are signed with
  HS256; passwords use Argon2 and bcrypt. These are symmetric or hash-based,
  and a quantum computer does not break them in practice.
- **Certificates and signatures.** Public certificate authorities do not yet
  issue post-quantum certificates. A signature forged in the future cannot be
  used against traffic recorded today, so there is nothing to do until they
  do.
- **Database and Redis TLS** ([TLS.md](./TLS.md)) run on the Compose network
  and are not changed here.
- **Third parties** — Google and Microsoft sign-in, Stripe, Twilio — terminate
  their own TLS.
