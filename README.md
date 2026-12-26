# Kickoff

A Quickshell bar plugin for live football: today's matches grouped by competition, followed clubs, league tables, match events, and goal notifications.

The pill on the bar shows a live score when a followed club is playing (`ARS 1-0 CHE  67'`), `LIVE N` when several matches are on, or the next followed kickoff. Click it for the panel.

## Features

- **Matches** — two-line score cards, grouped by competition, with yesterday / today / tomorrow.
- **Following** — pin clubs from search; their matches lift into a **YOUR CLUBS** group at the top of the Matches list, live games first, and come out of their league group so nothing shows twice. Each pinned row carries its competition crest in place of a league header.
- **Table** — Premier League, LaLiga, Bundesliga, Serie A, Ligue 1, Champions League, Europa League, MLS.
- **Match detail** — score, goal/card events, available match stats including shots and passing.
- **Goal toasts** — desktop notifications when a followed club scores.
- **The whistle** — full time gets its own moment on the bar, with a verdict for a followed club.
- Quota-conscious polling: every 5 minutes for a live followed club, 15 minutes for other live matches, and 30 minutes otherwise. Right-click to request a refresh.

## Goals

When a goal goes in, the bar stops what it is doing: the scoreline steps aside, a net swings in at the end of the pill, and the ball rolls across in an arc, spinning, until it is buried. The net bulges, a ring pings out from the impact, and a shout lands in place of the score — `GET IN!`, `TOP CORNER!`, `GOOOAAAL!` — before everything settles back to the new scoreline. Goals arriving together queue up rather than trampling each other.

The same goal lights the match up in the panel: the card pulses accent three times, the scoreline pops, and the row keeps a highlight for thirty seconds so a goal you missed is still obvious when you open the panel.

Follow clubs and only their goals get the treatment. Follow nobody and every goal does — the same rule the bar pill uses to pick what it shows.

To see it without waiting for a goal:

```bash
omarchy-shell atsokolas.kickoff celebrate
```

That runs the real path against the first match on screen, so it exercises exactly what a live goal does. The shout is joined by the scoring club's crest.

## Full time

When a match the bar was showing finishes, the ball — which has been fidgeting all match — bounces three times, each lower than the last, and comes to rest. The score gives way to a verdict for a beat: `THAT'S THE WIN 2-1`, `NEXT TIME 0-1`, or `HONOURS EVEN 1-1` for a followed club; plain `FT 2-1` for anyone else's match. A goal already in flight finishes first; the whistle waits.

```bash
omarchy-shell atsokolas.kickoff whistle
```

## Details

Each match sits on its own bordered card, so games never run together. A pulsing ⚽ marks anything live, and 🥅 sits beside whoever is ahead — mid-game or at full time. Cards lift a little under the cursor, the panel content settles in when it opens, and the refresh icon spins while it is working.

While a match is live the ball on the bar never sits quite still, and the one in the panel header rocks along with it. On a day with no fixtures at all, it rolls itself back and forth across the empty panel instead. The panel header keeps its own running commentary on the day.

## Requirements

- Omarchy Quattro (Quickshell plugin support)
- `curl`
- Network access for the score feed

A free [SportAPI](https://sportapi.ai/pricing) account and API key are required. No paid subscription is required for the documented free tier.

## Install

```bash
omarchy plugin add https://github.com/atsokolas/omarchy-kickoff-plugin.git --enable
```

That clones the plugin into `~/.config/omarchy/plugins/atsokolas.kickoff`, validates it against the shell's manifest schema, and puts it on the bar. Move it if it did not land where you want:

```bash
omarchy bar move atsokolas.kickoff --section right --before omarchy.network
```

Pull later changes with:

```bash
omarchy plugin update atsokolas.kickoff
```

## Use

- Left-click the bar pill to open or close the panel.
- Right-click or middle-click to refresh.
- **Matches / Following / Table** switch the main views.
- Click a match for events and stats. **Follow home / away** pins that club.
- Gear opens settings: goal notifications, all-competitions vs featured, and club search.

Keys while the panel is open:

| Key | Action |
| --- | --- |
| `1` `2` `3` | Matches / Following / Table |
| `h` `l` | Previous / next day |
| `j` `k` | Move through matches |
| Enter | Open match |
| `s` | Settings |
| `n` | Toggle goal notifications |
| `t` | Jump to today |
| `r` | Refresh |
| Esc | Back / close |

## Data and setup

The old unofficial FotMob feed returned HTTP 403 on scores, tables, details and search. This build uses the documented [SportAPI football API](https://sportapi.ai/docs); the free tier currently advertises live scores and all football endpoints, with 1,000 calls/day and 7,000/month. Availability depends on the provider and on its coverage. The slower default polling is intentional to conserve the free allowance.

1. Create a free account at [SportAPI](https://sportapi.ai/authorize) and create a key in [API keys](https://sportapi.ai/profile?tab=keys).
2. In your Omarchy terminal run the following (Bash). Paste the key at the hidden prompt, then return to Kickoff and right-click to refresh.

```bash
bash -c 'umask 077; dir="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/kickoff"; mkdir -p "$dir"; read -rsp "SportAPI key: " key; printf "\n"; [[ "$key" =~ ^[A-Za-z0-9_-]{12,160}$ ]] || exit 1; printf "%s\n" "$key" > "$dir/sportapi.key"; chmod 600 "$dir/sportapi.key"'
```

The key stays out of shell history, QML, request URLs and the repository. Kickoff reads the local file only when fetching data and sends it as an HTTPS header. Do not paste it into chat or commit it. Replacing the file is sufficient to rotate a key.

The API date calendar is Central European time; Kickoff fetches the necessary calendar days and filters UTC kickoffs to your local date. Previously followed clubs remain in settings and are matched to the new provider only when the name has a unique exact match in loaded clubs. Search includes clubs from fetched fixtures and standings; for another club first open its league table or match. Provider IDs are namespaced, so old IDs cannot accidentally select another club. Crests are omitted until authenticated, bounded image caching is added; the old crest service is not queried with new IDs.

A failed request or invalid response does not become an empty match day. The bar and panel display last successful refresh time/staleness; old rows stop claiming to be live. A quota error pauses requests until SportAPI’s stated daily or monthly reset (UTC). If its reset metadata is absent, the plugin conservatively waits until the next calendar month. The free plan has both 1,000 daily and 7,000 monthly requests; local-day fixture refreshes may require two requests. Match statistics and standings depend on provider coverage; missing values are not fabricated.

## Tests

```bash
./tests/run
```

## Remove

```bash
omarchy plugin disable atsokolas.kickoff
omarchy plugin remove atsokolas.kickoff --yes
```

## License

MIT.
