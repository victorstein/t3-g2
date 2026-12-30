# The dashboard widget

Shows a row of desks, three on the card and four in the expanded view: how many T3 agents work, how many need you, and which one has waited longest.
Whoever waits gets the first desks, longest first. After 30 minutes they lose patience. Threads without a desk are counted ("3 more not shown").
It only reads. It is not in the public package, because its address names your own machine and holds a secret.

## How it works

1. The Even app on the phone asks `https://<machine>.<tailnet>.ts.net:8443/<secret>` once a minute.
2. Tailscale Serve passes that to `127.0.0.1:8791` on the Mac. Only the tailnet can reach it.
3. launchd holds that port and starts `serve.mjs` for each request. It answers and exits, so nothing stays running.
4. `serve.mjs` reads T3's thread list with its own read-only login and returns counts, titles, states, times, and whether a thread is work or personal. Never messages.

The layout is part of the uploaded app. The texts and pictures come from the Mac with every answer, so changing them needs no upload: edit `desks.json`, or `WORDS` in `src/widget/desks.ts` (the two "T3 …" problems are in `answer.ts`) and then [update the Mac](#update-the-mac). One answer serves both the desks (app 0.4.0 and later) and the older list (0.3.0).

## Who works, and for what

Below the desks the card names who works, sorted into personal and work; the expanded view says it under each desk. Whoever needs you keeps the top of the card.

T3 has no such mark, so `serve.mjs` looks for a folder called `work` or `personal` in the path of the thread's project, and at the thread's group if that has one of those names. When neither says it, or they disagree, the card says "Other" and the desk says nothing: no label beats a wrong one.

## Who needs you

T3's own requests count: an approval, a question form, a step only you can do. So does a turn that ended with a question. T3 has no mark for that, so `serve.mjs` reads the last messages of the few threads it could apply to and looks for a question mark outside code, links, quotes, tables and drafts that start with an @name. The text stays on the server.

Such a question counts from the reply that asked it until you write there again, for 12 hours at most. Settled, snoozed and archived threads do not count, nor do subagents. A thread that another agent launched counts only if you wrote the last message in it.

An earlier question stays open when a later turn only reports, or fails. It misses a request without a question mark ("Say go and I start"), and a question in a draft or a checklist can raise a hand for nothing.

## The pictures

The repository and the app carry only an empty desk. The rest is yours to draw: `desks.json`, beside `serve.mjs`, is a list of looks, one for every pair of a hat and a desk item. Each look has six base64 PNGs of 100×100 px in greys on black, at most 20,000 base64 characters each:

```json
[{ "hat": "cap", "item": "mug", "work": "iVBORw0KGgo…", "ask": "…", "rage": "…", "sleep": "…", "away": "…", "free": "…" }, …]
```

`ask` waits for you, `rage` has waited 30 minutes, `sleep` is for nothing running, `away` for T3 not reachable, `free` for an unused desk. A missing or broken file or picture leaves that desk blank; the text always shows.

A thread gets a hat and an item at random when it appears, drawn from its id, and keeps them while it is on the widget. `~/.config/t3-g2-widget/looks.json` remembers who wears what, so that nobody changes when another thread comes or goes. Without that file everybody draws the same again, but whoever finds the hat or the item taken gets another, so some looks can change once. No two on a screen look the same, as long as there are at least four hats (`away` shows only the hat). The sleeping ones change once a day.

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

## Update the Mac

Do this before giving the phone a new app version: the new answer still serves the old one, not the other way round.

```sh
npm run build:widget-server          # in the repository
cp ~/.local/share/t3-g2-widget/serve.mjs ~/.local/share/t3-g2-widget/serve.previous.mjs
cp build/widget-server/serve.js ~/.local/share/t3-g2-widget/serve.mjs
```

For new pictures keep the old `desks.json` too, copy the new one beside it under another name and `mv` it into place, so no request reads half of it.

launchd starts the new file with the next request. To go back, first put the phone back on the app version that fits the older answer, then copy `serve.previous.mjs` over `serve.mjs`, and the `desks.json` from that time with it.

## Undo

```sh
tailscale serve --https=8443 off
launchctl bootout gui/$(id -u)/com.stein.t3-g2-widget
rm ~/Library/LaunchAgents/com.stein.t3-g2-widget.plist
t3 auth session list        # then: t3 auth session revoke <id of "G2 widget">
rm -r ~/.config/t3-g2-widget ~/.local/share/t3-g2-widget
```
