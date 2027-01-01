# Alerts on the glasses

A program on the Mac looks at T3 Code every 5 seconds and tells Home Assistant when an agent needs you. Home Assistant notifies the phone, and the Even app shows that on the glasses, also over an open app. Switch on notifications from Home Assistant in the Even app.

An alert holds no thread name, because it reaches the phone through Google's servers: "A Claude has a question", "Personal, waiting 1 min. 2 more need you, 3 working".

## What alerts

| | In your threads | In threads agents opened |
|---|---|---|
| Approval, question through a tool, "your step" | yes | yes |
| Question written in plain text, plan to approve | yes | only a question, and only until an agent writes there after you |
| Failure | yes | yes |
| Finished work of 5 minutes or more | yes | only when you started that turn |

It waits 15 seconds. When you wrote in that thread less than 5 minutes before, a question, failure or finished work waits 1 minute (`CHAT_SETTLE_MS`), and your answer there cancels it. Each moment alerts once, and the alert leaves the phone when it is settled. A second question in a thread whose first is still open gets no alert of its own.

**A thread an agent opened for you to talk in:** put its id in `~/.config/t3-g2-widget/own-threads`, one per line. It then alerts like one you opened. There, messages starting with `[Glasses]` count as yours too: they are for what you say to a voice assistant that passes it on through T3's tools. Any agent could write that mark, so name only threads you trust. The file is read at every look; without it nothing changes.

## When something is down

The program sends a sign of life every 2 minutes, only after T3 answered. After 10 minutes without one the automation sends "Claude alerts stopped". When Home Assistant itself is down, only the Mac shows a notice.

## Set up

It uses the T3 login of [the widget](widget.md#set-up-the-mac). In Home Assistant, create an automation from `docs/alerts-automation.json` with a long random `webhook_id` and your phone's notify action. Then:

```sh
umask 077
echo "http://<Home Assistant's address at home>:8123/api/webhook/<webhook_id>" > ~/.config/t3-g2-widget/alert-webhook
npm run build:alerts && cp build/widget-alert/alert.js ~/.local/share/t3-g2-widget/alert.mjs
sed -e "s|NODE|$(which node)|" -e "s|HOME_FOLDER|$HOME|g" docs/com.stein.t3-g2-alerts.plist > ~/Library/LaunchAgents/com.stein.t3-g2-alerts.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.stein.t3-g2-alerts.plist
```

The webhook only answers inside the home network. `alerts.log` beside it keeps every alert with its thread and time, on the Mac only.

After an update: copy the new file, then `launchctl kickstart -k gui/$(id -u)/com.stein.t3-g2-alerts`. `told.json` remembers what was told, so a restart repeats nothing.

## Undo

```sh
launchctl bootout gui/$(id -u)/com.stein.t3-g2-alerts
rm ~/Library/LaunchAgents/com.stein.t3-g2-alerts.plist ~/.local/share/t3-g2-widget/alert.mjs
```

Then delete the automation.
