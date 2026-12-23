# Phone access

Phone access opens the Albarque running on your computer from your own phone. The phone is a remote screen: data, credentials and background work stay on the computer, which must be on, awake and running Albarque. This is the first step. Phone apps, a relay and account sync are planned separately and are not built.

## Set it up

1. Install [Tailscale](https://tailscale.com/download) on the computer and the phone, signed in to the same account. Turn on MagicDNS and HTTPS certificates for the tailnet if Tailscale asks.
2. In Albarque on the computer, open Settings → Desktop app → Phone access and turn on **Allow connected phones**.
3. Run the command it shows, `tailscale serve --bg <port>`, and paste the `https://….ts.net` address that it prints.
4. Choose **Connect a phone**, scan the code with the phone's camera and tap **Connect**. The browser can then add Albarque to the home screen. If the home screen copy asks to connect, get a new code and type it in.

`tailscale serve` keeps running after a restart. To undo it, turn phone access off and run `tailscale serve reset`, which clears everything Tailscale serves from that computer.

Never use `tailscale funnel` for this. It publishes to the internet, and Albarque refuses those requests.

## How a request is checked

```text
phone browser ── Tailscale (WireGuard, HTTPS) ── tailscale serve ── 127.0.0.1:<phone port> ── phone guard ── app
app window ───────────────────────────────────────────────────── 127.0.0.1:<app port> ──── window guard ─── app
```

The phone has its own listener and guard, [phone-access.mjs](../desktop/phone-access.mjs). Both listeners are on loopback, and the window's guard is unchanged. In order, the phone guard requires:

1. The exact saved Tailscale host name, which also stops DNS rebinding.
2. No Funnel mark.
3. The app's own origin. Changes must name it. Other computers on a tailnet count as the same site for cookies, so `SameSite` is not enough.
4. The key of a paired phone, from the same Tailscale account that paired it, used within the last 30 days.
5. A route phones may use. Only listed API areas are open, minus the computer-only routes: provider sign-in, exports and backups, resets, credentials, AI keys, permissions, installing or removing extensions, and deleting mail forever.

It then removes the key and the proxy headers and passes the request to the app as the window's own. Redirects to the app's local address are mapped back to the Tailscale one.

## Pairing

The code has 50 random bits, works once, and ends after five minutes or ten wrong tries. In the QR code it follows `#`, so it is never sent in a request address or written to a log. The phone receives a 256-bit key in a `__Host-` cookie that is `Secure`, `HttpOnly` and `SameSite=Strict`. `phone-access.json` in the data folder keeps only its SHA-256 hash. The computer shows a notification for every new phone.

Only the desktop window can turn phone access on, create a code, or list and remove phones: these go through the preload bridge, not a web route. Removing a phone also closes its open connections, including live updates. A temporary session offers no phone access.

## Limits of this version

- Like most phone mail apps, Albarque relies on the phone's own screen lock and does not ask again before sending mail. Remove a lost phone on the computer. An app lock could be an optional setting later.
- The phone gets no notifications and shows nothing while the computer is unreachable.
- Connecting a mail or calendar account has to be done on the computer.

## Adding a route

A new API area is closed to phones until it is added to `AREAS`. A new route inside an open area is available to phones. If it handles credentials, permissions, exports or permanent deletion, add it to the computer-only rules and to [the tests](../desktop/phone-access.test.mjs).
