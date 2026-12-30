# The dashboard widget

Shows how many T3 agents work, how many need you, which one has waited longest, and up to six threads in the expanded view.
It only reads. It is not in the public package, because its address names your own machine and holds a secret.

## How it works

1. The Even app on the phone asks `https://<machine>.<tailnet>.ts.net:8443/<secret>` once a minute.
2. Tailscale Serve passes that to `127.0.0.1:8791` on the Mac. Only the tailnet can reach it.
3. launchd holds that port and starts `serve.mjs` for each request. It answers and exits, so nothing stays running.
4. `serve.mjs` reads T3's thread list with its own read-only login and returns counts, titles, states and times. Never messages.

The times are as old as "As of". When the phone cannot reach the Mac (Tailscale off, Mac asleep), the Even app keeps the last content, so an old "As of" is the only sign.

`~/.config/t3-g2-widget/last-fetch` says when the last good request came, from which tailnet address and app version. Only the last one is kept.

## Set up the Mac

```sh
umask 077
mkdir -p ~/.config/t3-g2-widget ~/.local/share/t3-g2-widget
openssl rand -hex 24 > ~/.config/t3-g2-widget/secret
t3 auth session issue --scope orchestration:read --ttl 365d --label "G2 widget" --token-only > ~/.config/t3-g2-widget/t3-token
npm run build:widget-server && cp build/widget-server/serve.js ~/.local/share/t3-g2-widget/serve.mjs
sed -e "s|NODE|$(which node)|" -e "s|HOME_FOLDER|$HOME|g" docs/com.stein.t3-g2-widget.plist > ~/Library/LaunchAgents/com.stein.t3-g2-widget.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.stein.t3-g2-widget.plist
tailscale serve --bg --https=8443 http://127.0.0.1:8791
```

The plist keeps the full path of `node`: run the `sed` and `launchctl` lines again after changing Node versions.

## Build

Write the address, secret included, into the git-ignored `.widget-url.local`, then `npm run pack:widget` makes `t3-g2-widget.ehpk`. Never attach that file to a public release.

## Undo

```sh
tailscale serve --https=8443 off
launchctl bootout gui/$(id -u)/com.stein.t3-g2-widget
rm ~/Library/LaunchAgents/com.stein.t3-g2-widget.plist
t3 auth session list        # then: t3 auth session revoke <id of "G2 widget">
rm -r ~/.config/t3-g2-widget ~/.local/share/t3-g2-widget
```
