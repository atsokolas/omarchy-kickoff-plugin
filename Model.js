// Pure helpers for the Kickoff Omarchy plugin. QML imports this file; Node
// tests require the same exports at the bottom.

var API_BASE = "https://site.api.espn.com/apis"
var SOCCER_BASE = API_BASE + "/site/v2/sports/soccer/all"
var IMAGE_HOST = "https://a.espncdn.com"
// The Nerd Font MDI block in JetBrainsMono is offset from the v3 codepoints,
// so U+F0878 lands on a "high definition" badge rather than a ball. Use the
// emoji instead — the shell falls back to Noto Color Emoji for these.
var BALL_GLYPH = "⚽"
var NET_GLYPH = "🥅"
var SOCCER_GLYPH = BALL_GLYPH
var APP_NAME = "Kickoff"
// Hard ceilings on what the feed may send, about ten times the largest real
// responses (a busy Saturday is ~3.3 MB, a match ~400 KB, a table ~140 KB).
// Anything bigger is refused before it reaches the shell's memory.
var FEED_LIMITS = {
  matches: 32 * 1024 * 1024,
  details: 4 * 1024 * 1024,
  fixtures: 4 * 1024 * 1024,
  league: 2 * 1024 * 1024,
  search: 512 * 1024
}
// curl's exit code when --max-filesize refuses a declared length.
var FEED_TOO_LARGE_EXIT = 63

// `slug` names the league in the table URL; `crest` is its logo's number.
// Neither is on the day's scoreboard, so both live here.
var FEATURED_LEAGUES = [
  { id: "700", slug: "eng.1", crest: 23, name: "Premier League" },
  { id: "740", slug: "esp.1", crest: 15, name: "LaLiga" },
  { id: "720", slug: "ger.1", crest: 10, name: "Bundesliga" },
  { id: "730", slug: "ita.1", crest: 12, name: "Serie A" },
  { id: "710", slug: "fra.1", crest: 9, name: "Ligue 1" },
  { id: "775", slug: "uefa.champions", crest: 2, name: "Champions League" },
  { id: "776", slug: "uefa.europa", crest: 2310, name: "Europa League" },
  { id: "770", slug: "usa.1", crest: 19, name: "MLS" }
]

function featuredLeague(id) {
  for (var i = 0; i < FEATURED_LEAGUES.length; i++)
    if (FEATURED_LEAGUES[i].id === String(id)) return FEATURED_LEAGUES[i]
  return null
}

function pad2(value) {
  var n = Number(value)
  if (!isFinite(n)) return "00"
  n = Math.floor(n)
  return n < 10 ? "0" + n : String(n)
}

function dateKeyFromDate(date) {
  var d = date instanceof Date ? date : new Date(date)
  if (isNaN(d.getTime())) return ""
  return String(d.getFullYear()) + pad2(d.getMonth() + 1) + pad2(d.getDate())
}

function parseDateKey(key) {
  var s = String(key || "")
  if (!/^\d{8}$/.test(s)) return null
  var d = new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)))
  return isNaN(d.getTime()) ? null : d
}

function shiftDateKey(key, days) {
  var d = parseDateKey(key)
  if (!d) return String(key || "")
  d.setDate(d.getDate() + (parseInt(days, 10) || 0))
  return dateKeyFromDate(d)
}

var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function dateHeading(key, todayKey) {
  var current = String(key || "")
  var today = String(todayKey || "")
  if (current && current === today) return "Today"
  if (current && current === shiftDateKey(today, -1)) return "Yesterday"
  if (current && current === shiftDateKey(today, 1)) return "Tomorrow"
  var d = parseDateKey(current)
  if (!d) return current
  return DAY_NAMES[d.getDay()] + " " + d.getDate() + " " + MONTH_NAMES[d.getMonth()]
}

function matchesUrl(dateKey) {
  return SOCCER_BASE + "/scoreboard?limit=1000&dates=" + encodeURIComponent(String(dateKey || ""))
}

function matchDetailsUrl(matchId) {
  return SOCCER_BASE + "/summary?event=" + encodeURIComponent(String(matchId || ""))
}

function fixturesUrl(teamId) {
  return SOCCER_BASE + "/teams/" + encodeURIComponent(String(teamId || "")) + "/schedule?fixture=true"
}

function leagueUrl(leagueId) {
  var league = featuredLeague(leagueId)
  return league ? API_BASE + "/v2/sports/soccer/" + league.slug + "/standings" : ""
}

function searchUrl(term) {
  return API_BASE + "/search/v2?type=team&limit=20&query=" + encodeURIComponent(String(term || ""))
}

function matchPageUrl(matchId) {
  return "https://www.espn.com/soccer/match/_/gameId/" + encodeURIComponent(String(matchId || ""))
}

// Crests come only from the feed's own image host, over HTTPS, shrunk there
// from 500px to the largest size the panel draws.
var CREST_SIZE = 96
var CREST_BASE = IMAGE_HOST + "/combiner/i?w=" + CREST_SIZE + "&h=" + CREST_SIZE + "&img="

function crestUrl(value) {
  var url = String(value || "")
  if (url.indexOf(IMAGE_HOST + "/") !== 0) return ""
  var path = url.slice(IMAGE_HOST.length)
  if (!/^\/[A-Za-z0-9_\/.-]{1,120}\.png$/.test(path) || path.indexOf("..") !== -1) return ""
  return CREST_BASE + path
}

function leagueLogoUrl(leagueId) {
  var league = featuredLeague(leagueId)
  return league ? crestUrl(IMAGE_HOST + "/i/leaguelogos/soccer/500/" + league.crest + ".png") : ""
}

// curl stops at --max-filesize when the size is declared; head stops a
// chunked or lying response one byte past the cap, which fails curl and so
// the command. Should the extra byte slip through, parseJson refuses it.
var FETCH_SCRIPT = 'set -o pipefail; ' +
  'curl -fsS --compressed --max-time "$1" --max-filesize "$2" -H "Accept: application/json" -- "$3" | head -c "$(($2 + 1))"'

function curlCommand(url, timeoutSec, maxBytes) {
  var timeout = String(Math.max(4, parseInt(timeoutSec, 10) || 12))
  var cap = parseInt(maxBytes, 10)
  if (!isFinite(cap) || cap <= 0) cap = FEED_LIMITS.matches
  var target = String(url || "")
  if (target.indexOf(API_BASE + "/") !== 0) target = ""
  return ["bash", "-c", FETCH_SCRIPT, "kickoff-fetch", timeout, String(cap), target]
}

// Real crests run to 24 KB, and a busy day shows about 700 of them.
var CREST_LIMITS = { bytes: 64 * 1024, count: 2000, batch: 40, retryMs: 10 * 60 * 1000 }
// How a PNG of exactly the size asked for begins, so a small file cannot
// unpack into a huge picture.
var CREST_HEADER = "89504e470d0a1a0a0000000d49484452" + hex32(CREST_SIZE) + hex32(CREST_SIZE)

function hex32(value) {
  return ("0000000" + value.toString(16)).slice(-8)
}

// The file name a crest is kept under, or "" for anything but a crest URL.
// Saved clubs carry their logo in the settings, so this checks those too.
function crestName(url) {
  var value = String(url || "")
  if (value.indexOf(CREST_BASE) !== 0) return ""
  var path = value.slice(CREST_BASE.length)
  return crestUrl(IMAGE_HOST + path) ? path.slice(1).replace(/\//g, ",") : ""
}

// Fetches the crests not already in the folder, keeps those that are what
// they should be, and prints the name of each one there.
var CREST_SCRIPT = 'dir="$1" cap="$2" header="$3"; shift 3; ' +
  'mkdir -p "$dir" && tmp=$(mktemp -d "$dir/.XXXXXX") || exit 1; trap \'rm -rf "$tmp"\' EXIT; ' +
  'names=() get=(); while (($#)); do names+=("$1"); [ -f "$dir/$1" ] || get+=(-o "$tmp/$1" "$2"); shift 2; done; ' +
  '((${#get[@]})) && curl -fsZ --parallel-max 8 --max-time 10 --max-filesize "$cap" --remove-on-error "${get[@]}"; ' +
  'for name in "${names[@]}"; do ' +
  '[ -f "$tmp/$name" ] && [ "$(head -c 24 "$tmp/$name" | od -An -v -tx1 | tr -d " \\n")" = "$header" ] && mv "$tmp/$name" "$dir/$name"; ' +
  '[ -f "$dir/$name" ] && printf "%s\\n" "$name"; done; exit 0'

function crestCommand(dir, urls) {
  return urls.reduce(function (command, url) {
    return command.concat(crestName(url), url)
  }, ["bash", "-c", CREST_SCRIPT, "kickoff-crests", dir, String(CREST_LIMITS.bytes), CREST_HEADER])
}

function openMatchCommand(matchId) {
  return ["xdg-open", matchPageUrl(matchId)]
}

function notificationText(text) {
  var value = String(text || "").replace(/\s+/g, " ").trim()
  if (value.length > 180) value = value.substring(0, 177) + "…"
  return value.charAt(0) === "-" ? "\u2060" + value : value
}

function toastCommand(toast) {
  return [
    "omarchy-notification-send",
    "--app-name", APP_NAME,
    "-g", SOCCER_GLYPH,
    "-u", toast.quiet ? "low" : "normal",
    notificationText(toast.headline),
    notificationText(toast.description)
  ]
}

function parseJson(raw, maxBytes) {
  var text = String(raw || "")
  // Belt and braces behind the fetch cap: never parse more than it allows.
  var cap = parseInt(maxBytes, 10)
  if (isFinite(cap) && cap > 0 && text.length > cap) return { ok: false, value: null, error: "The score feed sent too much" }
  try {
    return { ok: true, value: JSON.parse(text), error: "" }
  } catch (e) {
    return { ok: false, value: null, error: "Could not read the score feed" }
  }
}

function isHex(value) {
  return /^[0-9a-fA-F]{6}$/.test(String(value || ""))
}

// A side of a match, as both the scoreboard and the match page send it.
function teamRef(raw, state) {
  var side = raw || {}
  var team = side.team || {}
  var logo = team.logo || (team.logos && team.logos[0] && team.logos[0].href)
  // The feed says "0" before kickoff and for postponed games.
  var score = state === "live" || state === "finished" ? parseInt(side.score, 10) : NaN
  return {
    id: String(team.id || ""),
    name: String(team.shortDisplayName || team.displayName || ""),
    logo: crestUrl(logo),
    colors: [team.color, team.alternateColor].filter(isHex).map(function (hex) { return "#" + hex }),
    form: String(side.form || ""),
    score: isNaN(score) ? null : score
  }
}

function sideOf(competitors, homeAway) {
  var list = competitors || []
  for (var i = 0; i < list.length; i++) if (list[i].homeAway === homeAway) return list[i]
  return null
}

function kickoffLabel(utcTime) {
  if (!utcTime) return ""
  var d = new Date(utcTime)
  if (isNaN(d.getTime())) return ""
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes())
}

function matchState(status) {
  var type = (status && status.type) || {}
  if (type.state === "in") return "live"
  if (type.state === "post") return type.completed ? "finished" : "cancelled"
  return "upcoming"
}

// Goals in the order they went in. An own goal counts for, and carries the id
// of, the club it was given to.
function goalsOf(details) {
  return (details || [])
    .filter(function (detail) { return detail.scoringPlay && !detail.shootout })
    .map(function (detail) {
      var player = (detail.athletesInvolved && detail.athletesInvolved[0]) || {}
      return {
        teamId: String((detail.team && detail.team.id) || ""),
        label: String(player.displayName || "") + (detail.ownGoal ? " OG" : detail.penaltyKick ? " (pen)" : ""),
        clock: String((detail.clock && detail.clock.displayValue) || "")
      }
    })
}

// The scoreboard lists names by market, a club's schedule one per channel.
function channelsOf(broadcasts) {
  var names = []
  ;(broadcasts || []).forEach(function (b) {
    names = names.concat(b.names || (b.media && b.media.shortName) || [])
  })
  return names.join(", ")
}

// The scoreboard and the match page wrap the same competition record.
function normalizeMatch(competition, league) {
  var c = competition || {}
  var state = matchState(c.status)
  return {
    id: String(c.id || ""),
    leagueId: league.id,
    leagueName: league.name,
    timeTS: Date.parse(c.date) || 0,
    utcTime: String(c.date || ""),
    home: teamRef(sideOf(c.competitors, "home"), state),
    away: teamRef(sideOf(c.competitors, "away"), state),
    goals: goalsOf(c.details),
    channels: channelsOf(c.broadcasts),
    state: state,
    // "67'", "HT", "FT", "Postponed"
    statusText: String((c.status && c.status.type && c.status.type.shortDetail) || "")
  }
}

// The day arrives as one flat list. A match names its league by the id inside
// its uid ("s:600~l:700~e:…") and a note: "UEFA Champions League, League Phase".
function leagueOf(event, competition) {
  var id = (/~l:(\d+)/.exec(String(event.uid || "")) || [])[1] || ""
  var featured = featuredLeague(id)
  return { id: id, name: featured ? featured.name : String(competition.altGameNote || "").split(", ")[0] }
}

function parseMatches(raw) {
  var parsed = parseJson(raw, FEED_LIMITS.matches)
  if (!parsed.ok || !parsed.value || !Array.isArray(parsed.value.events))
    return { ok: false, error: parsed.error || "Unexpected matches payload", leagues: [] }
  var leagues = []
  var byId = {}
  parsed.value.events.forEach(function (event) {
    var competition = event && event.competitions && event.competitions[0]
    if (!competition) return
    var league = leagueOf(event, competition)
    if (!byId[league.id]) {
      byId[league.id] = { id: league.id, name: league.name, matches: [] }
      leagues.push(byId[league.id])
    }
    byId[league.id].matches.push(normalizeMatch(competition, league))
  })
  return { ok: true, error: "", leagues: leagues }
}

// A followed club's place in its league and the matches it has left.
function parseFixtures(raw) {
  var parsed = parseJson(raw, FEED_LIMITS.fixtures)
  if (!parsed.ok || !parsed.value || !Array.isArray(parsed.value.events)) return null
  return {
    standing: String((parsed.value.team && parsed.value.team.standingSummary) || ""),
    matches: parsed.value.events.map(function (event) {
      var league = event.league || {}
      var featured = featuredLeague(league.id)
      return normalizeMatch(event.competitions && event.competitions[0], {
        id: String(league.id || ""),
        name: featured ? featured.name : String(league.shortName || league.name || "")
      })
    })
  }
}

// What is still to be played, soonest first, each match once: the day's
// scoreboard and both clubs' schedules can all carry the same one. The first
// copy speaks for the match, so pass the scoreboard's, the freshest, first.
// A late kickoff keeps its place for a while.
var LATE_KICKOFF_MS = 30 * 60 * 1000

function upcomingMatches(matches, nowMs) {
  var seen = {}
  return matches
    .filter(function (match) {
      var first = !seen[match.id]
      seen[match.id] = true
      return first && match.state === "upcoming" && match.timeTS >= nowMs - LATE_KICKOFF_MS
    })
    .sort(compareMatches)
}

// "in 43m", "14:15", "Tue 14:15", "2 Jan 14:15"
function whenLabel(timeTS, nowMs) {
  var minutes = Math.ceil((timeTS - nowMs) / 60000)
  if (minutes <= 0) return "any moment"
  if (minutes <= 60) return "in " + minutes + "m"
  var kickoff = new Date(timeTS)
  var now = new Date(nowMs)
  var days = Math.round((new Date(kickoff).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return kickoffLabel(timeTS)
  var day = days < 7 ? DAY_NAMES[kickoff.getDay()] : kickoff.getDate() + " " + MONTH_NAMES[kickoff.getMonth()]
  return day + " " + kickoffLabel(timeTS)
}

function matchTitle(match) {
  return match.home.name + " vs " + match.away.name
}

// ---- Spoilers ---------------------------------------------------------
// Takes the result out of followed clubs' matches until they are opened.
// Applied to the day before anything reads it, so the bar, the toasts and the
// panel cannot give away what they were never told.
function hideSpoilers(leagues, followed, revealedIds) {
  return leagues.map(function (league) {
    return Object.assign({}, league, { matches: league.matches.map(function (match) {
      var played = match.state === "live" || match.state === "finished"
      if (!played || revealedIds[match.id] || !involvedFollowed(match, followed)) return match
      return Object.assign({}, match, {
        state: "hidden",
        statusText: "Hidden",
        goals: [],
        home: Object.assign({}, match.home, { score: null, form: "" }),
        away: Object.assign({}, match.away, { score: null, form: "" })
      })
    }) })
  })
}

// ---- Matchday ---------------------------------------------------------

var BRIEFING_HOUR = 8

function matchdayBriefings(matches, nowMs) {
  var now = new Date(nowMs)
  if (now.getHours() < BRIEFING_HOUR) return []
  return upcomingMatches(matches, nowMs)
    .filter(function (match) { return dateKeyFromDate(new Date(match.timeTS)) === dateKeyFromDate(now) })
    .map(function (match) {
      var form = [match.home, match.away]
        .filter(function (team) { return team.form !== "" })
        .map(function (team) { return team.name + " " + team.form })
      return {
        quiet: true,
        headline: "Matchday · " + matchTitle(match),
        description: [kickoffLabel(match.timeTS), match.channels].concat(form).filter(String).join(" · ")
      }
    })
}

function flattenMatches(leagues) {
  var out = []
  var list = leagues || []
  for (var i = 0; i < list.length; i++) {
    var matches = list[i].matches || []
    for (var j = 0; j < matches.length; j++) out.push(matches[j])
  }
  return out
}

function indexIds(values) {
  var map = {}
  var list = parseIdList(values)
  for (var i = 0; i < list.length; i++) map[String(list[i].id)] = true
  return map
}

// QML hands settings arrays over as V4 wrappers that fail Array.isArray, so
// accept anything indexable. Without this, a followed-teams list stringifies
// to "[object V4ReferenceObject]" and gets shredded into junk entries.
function arrayLike(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== "object") return null
  if (typeof value.length !== "number" || value.length < 0) return null
  var copy = []
  for (var i = 0; i < value.length; i++) copy.push(value[i])
  return copy
}

function parseIdList(value) {
  if (!value && value !== 0) return []
  if (typeof value === "string") return parseIdText(value)
  var list = arrayLike(value)
  if (list === null) return parseIdText(String(value))
  {
    var out = []
    var seen = {}
    for (var i = 0; i < list.length; i++) {
      var item = list[i]
      var team = null
      if (item && typeof item === "object") {
        var id = String(item.id || "").trim()
        if (!id) continue
        team = { id: id, name: String(item.name || id), logo: String(item.logo || "") }
      } else {
        var sid = String(item || "").trim()
        if (!sid) continue
        team = { id: sid, name: sid, logo: "" }
      }
      if (seen[team.id]) continue
      seen[team.id] = true
      out.push(team)
    }
    return out
  }
}

function parseIdText(value) {
  var text = String(value === undefined || value === null ? "" : value).trim()
  if (!text) return []
  // A bracketed string is either JSON or a stringified object. Never split
  // the latter on whitespace — that is what produced the junk entries.
  if (text.charAt(0) === "[") {
    var parsed = parseJson(text)
    return parsed.ok ? parseIdList(parsed.value) : []
  }
  return parseIdList(text.split(/[,\s]+/))
}

function featuredIds(value) {
  var list = parseIdList(value)
  return list.length ? list : parseIdList(FEATURED_LEAGUES)
}

function isFollowed(teams, id) {
  return !!indexIds(teams)[String(id || "")]
}

function toggleFollowed(teams, team) {
  var id = String(team && team.id || "").trim()
  if (!id) return parseIdList(teams)
  var list = parseIdList(teams)
  var next = []
  var found = false
  for (var i = 0; i < list.length; i++) {
    if (String(list[i].id) === id) {
      found = true
      continue
    }
    next.push(list[i])
  }
  if (!found) {
    next.push({ id: id, name: String(team.name || id), logo: String(team.logo || "") })
  }
  return next
}

function involvedFollowed(match, followedIds) {
  if (!match) return false
  var followed = indexIds(followedIds)
  return !!(followed[String(match.home && match.home.id)] || followed[String(match.away && match.away.id)])
}

function filterLeagues(leagues, featured, followed, mode) {
  var list = leagues || []
  if (String(mode || "featured") === "all") return list
  var feat = indexIds(featuredIds(featured))
  var fol = indexIds(followed)
  var out = []
  var liveFallback = []
  for (var i = 0; i < list.length; i++) {
    var lg = list[i]
    var featuredHit = feat[String(lg.id)]
    var followedHit = false
    var liveHit = false
    var matches = lg.matches || []
    for (var j = 0; j < matches.length; j++) {
      if (involvedFollowed(matches[j], followed)) followedHit = true
      if (matches[j].state === "live") liveHit = true
    }
    if (featuredHit || followedHit) out.push(lg)
    else if (liveHit) liveFallback.push(lg)
  }
  if (out.length === 0) return liveFallback
  return out
}

var PINNED_LEAGUE_ID = "followed"
var PINNED_LEAGUE_NAME = "YOUR CLUBS"

function matchOrderRank(match) {
  var state = match ? match.state : ""
  if (state === "live" || state === "hidden") return 0
  if (state === "upcoming") return 1
  if (state === "finished") return 2
  return 3
}

// Live first, then whatever kicks off soonest, then what is already done.
function compareMatches(a, b) {
  var rank = matchOrderRank(a) - matchOrderRank(b)
  if (rank !== 0) return rank
  return Number((a && a.timeTS) || 0) - Number((b && b.timeTS) || 0)
}

// Lifts every match involving a followed club into a pinned group at the top
// of the day, and takes them out of their league groups so nothing appears
// twice. Follow nobody and the list comes back untouched.
function pinFollowed(leagues, followed) {
  var list = arrayLike(leagues) || []
  var followedList = parseIdList(followed)
  if (!followedList.length) return list

  var pinned = []
  var rest = []
  for (var i = 0; i < list.length; i++) {
    var league = list[i] || {}
    var matches = arrayLike(league.matches) || []
    var remaining = []
    for (var j = 0; j < matches.length; j++) {
      if (involvedFollowed(matches[j], followedList)) pinned.push(matches[j])
      else remaining.push(matches[j])
    }
    if (remaining.length === matches.length) {
      rest.push(league)
      continue
    }
    if (!remaining.length) continue
    var copy = {}
    for (var key in league) copy[key] = league[key]
    copy.matches = remaining
    rest.push(copy)
  }

  if (!pinned.length) return list
  pinned.sort(compareMatches)
  return [{
    id: PINNED_LEAGUE_ID,
    name: PINNED_LEAGUE_NAME,
    pinned: true,
    matches: pinned
  }].concat(rest)
}

function followingMatches(leagues, followed) {
  var list = flattenMatches(leagues)
  var out = []
  for (var i = 0; i < list.length; i++) {
    if (involvedFollowed(list[i], followed)) out.push(list[i])
  }
  return out
}

function liveMatches(leagues) {
  var list = flattenMatches(leagues)
  var out = []
  for (var i = 0; i < list.length; i++) {
    if (list[i].state === "live") out.push(list[i])
  }
  return out
}

function matchClock(match) {
  if (!match) return ""
  if (match.state === "hidden") return match.statusText
  if (match.state === "cancelled") return match.statusText || "PP"
  if (match.state === "finished") return match.statusText || "FT"
  if (match.state === "live") return match.statusText || "LIVE"
  return kickoffLabel(match.utcTime)
}

function hasScore(team) {
  return !!(team && team.score !== null && team.score !== undefined && team.score !== "")
}

function scoreLabel(match) {
  if (!match) return "-"
  if (match.state === "upcoming" || match.state === "cancelled") return "-"
  if (hasScore(match.home) && hasScore(match.away))
    return match.home.score + " - " + match.away.score
  return "-"
}

function compactScore(match) {
  if (!match) return "-"
  if (match.state === "upcoming" || match.state === "cancelled") return "vs"
  if (match.home && match.home.score !== null && match.away && match.away.score !== null)
    return match.home.score + "-" + match.away.score
  return "vs"
}

// What the bar says: the live score, else the next match, else its name.
// `next` is the followed clubs' next match. A live score the feed has stopped
// confirming carries its age instead of passing for current.
function barHeadline(leagues, followed, next, nowMs, staleMinutes) {
  var live = liveMatches(leagues)
  var mine = followingMatches(live.length ? [{ matches: live }] : [], followed)
  var shown = parseIdList(followed).length ? mine : live

  function liveText(text) {
    return staleMinutes ? { text: text + " · " + staleMinutes + "m old", live: false } : { text: text, live: true }
  }

  if (shown.length === 1) {
    var match = shown[0]
    return liveText(match.home.name + " " + compactScore(match) + " " + match.away.name + "  " + matchClock(match))
  }
  if (shown.length > 1) return liveText("LIVE " + shown.length)
  if (next) return { text: matchTitle(next) + " · " + whenLabel(next.timeTS, nowMs), live: false }
  if (live.length) return liveText("LIVE " + live.length)
  return { text: APP_NAME, live: false }
}

// Minutes since the scores last arrived, or 0 while they are fresh enough to
// trust: a few missed polls is a hiccup, not a stale score.
function staleMinutes(updatedMs, nowMs, pollMs) {
  var age = nowMs - updatedMs
  return updatedMs > 0 && age > pollMs * 4 ? Math.max(1, Math.round(age / 60000)) : 0
}

function scoreSnapshot(leagues) {
  var map = {}
  var matches = flattenMatches(leagues)
  for (var i = 0; i < matches.length; i++) {
    var m = matches[i]
    // A hidden match has no score to compare, so opening it is not a goal.
    if (m.state === "hidden") continue
    map[String(m.id)] = {
      home: m.home && m.home.score !== null ? m.home.score : 0,
      away: m.away && m.away.score !== null ? m.away.score : 0,
      state: m.state,
      homeName: m.home ? m.home.name : "",
      awayName: m.away ? m.away.name : "",
      homeId: m.home ? String(m.home.id) : "",
      awayId: m.away ? String(m.away.id) : "",
      homeLogo: m.home ? m.home.logo : "",
      awayLogo: m.away ? m.away.logo : "",
      homeColors: m.home ? m.home.colors : [],
      awayColors: m.away ? m.away.colors : [],
      goals: m.goals || [],
      leagueName: m.leagueName || ""
    }
  }
  return map
}

// "Lewandowski 67'". The score can move before the feed says who scored, so a
// name counts only once the club has as many goals listed as on the board.
function scorerOf(goals, teamId, score) {
  var theirs = (goals || []).filter(function (goal) { return goal.teamId === teamId })
  var last = theirs[theirs.length - 1]
  return last && last.label && theirs.length === score ? (last.label + " " + last.clock).trim() : ""
}

// Core goal scan. `accept` filters which matches count; everything else is
// shared between the toast path (followed clubs only) and the celebration
// path (whatever the bar is actually showing).
function scanGoals(previous, current, accept) {
  var events = []
  if (!previous || !current) return events
  for (var id in current) {
    if (!Object.prototype.hasOwnProperty.call(current, id)) continue
    var now = current[id]
    var was = previous[id]
    if (!now || !was) continue
    if (accept && !accept(now)) continue
    var homeUp = Number(now.home) > Number(was.home)
    var awayUp = Number(now.away) > Number(was.away)
    if (!homeUp && !awayUp) continue
    var side = homeUp ? "home" : "away"
    var team = homeUp ? now.homeName : now.awayName
    var scorer = scorerOf(now.goals, homeUp ? now.homeId : now.awayId, Number(homeUp ? now.home : now.away))
    events.push({
      matchId: String(id),
      side: side,
      team: team,
      teamId: homeUp ? now.homeId : now.awayId,
      teamLogo: homeUp ? now.homeLogo : now.awayLogo,
      colors: (homeUp ? now.homeColors : now.awayColors) || [],
      scorer: scorer,
      opponent: homeUp ? now.awayName : now.homeName,
      homeName: now.homeName,
      awayName: now.awayName,
      homeScore: Number(now.home),
      awayScore: Number(now.away),
      leagueName: now.leagueName || "",
      headline: "GOAL · " + now.homeName + " " + now.home + "-" + now.away + " " + now.awayName,
      description: [scorer || team, now.leagueName].filter(String).join(" · ")
    })
  }
  return events
}

function goalEvents(previous, current, followed) {
  var followedList = parseIdList(followed)
  if (!followedList.length) return []
  var fol = indexIds(followedList)
  return scanGoals(previous, current, function (now) {
    return !!(fol[now.homeId] || fol[now.awayId])
  }).map(function (event) {
    event.conceded = !fol[event.teamId]
    return event
  })
}

// What the bar celebrates. Follow clubs and it is their goals only; follow
// nobody and every goal is worth a little animation. Same rule the bar
// headline uses, so the pill never celebrates a match it is not showing.
function celebrationEvents(previous, current, followed) {
  if (parseIdList(followed).length) return goalEvents(previous, current, followed)
  return scanGoals(previous, current, null)
}

// The whistle. A match the bar was showing has just gone from live to
// finished; same acceptance rule as the goals, so it never marks the end of
// a match it never celebrated.
function fullTimeEvents(previous, current, followed) {
  var events = []
  if (!previous || !current) return events
  var followedList = parseIdList(followed)
  var fol = indexIds(followedList)
  for (var id in current) {
    if (!Object.prototype.hasOwnProperty.call(current, id)) continue
    var now = current[id]
    var was = previous[id]
    if (!now || !was || was.state !== "live" || now.state !== "finished") continue
    var mine = fol[now.homeId] ? "home" : (fol[now.awayId] ? "away" : "")
    if (followedList.length && !mine) continue
    var home = Number(now.home), away = Number(now.away)
    events.push({
      matchId: String(id),
      homeName: now.homeName,
      awayName: now.awayName,
      homeScore: home,
      awayScore: away,
      winner: home === away ? "" : (home > away ? "home" : "away"),
      mine: mine,
      leagueName: now.leagueName || "",
      headline: "FT · " + now.homeName + " " + home + "-" + away + " " + now.awayName
    })
  }
  return events
}

// What the bar says at the whistle. A followed club gets a verdict; a
// neutral's match just gets the score.
function fullTimeCaption(event) {
  if (!event) return "FULL TIME"
  var score = String(event.homeScore) + "-" + String(event.awayScore)
  if (!event.mine) return "FT " + score
  if (!event.winner) return "HONOURS EVEN " + score
  return (event.winner === event.mine ? "THAT'S THE WIN " : "NEXT TIME ") + score
}

// Synthesises the whistle for the first match on screen, for the demo hook
// (`omarchy-shell atsokolas.kickoff whistle`).
function demoFullTimeEvent(match, followed) {
  var m = match && match.home && match.away ? match : {
    id: "demo", state: "live", leagueName: "",
    home: { id: "", name: "Kickoff FC", score: 2 },
    away: { id: "", name: "Real Nowhere", score: 1 }
  }
  var row = {
    home: hasScore(m.home) ? Number(m.home.score) : 0,
    away: hasScore(m.away) ? Number(m.away.score) : 0,
    homeName: m.home.name, awayName: m.away.name,
    homeId: String(m.home.id), awayId: String(m.away.id),
    leagueName: m.leagueName || ""
  }
  var before = {}, after = {}
  before[String(m.id)] = Object.assign({ state: "live" }, row)
  after[String(m.id)] = Object.assign({ state: "finished" }, row)
  var events = fullTimeEvents(before, after, followed)
  return events.length ? events[0] : null
}

var CELEBRATION_LINES = [
  "GET IN!",
  "GOAL!",
  "BACK OF THE NET!",
  "HAVE IT!",
  "TOP CORNER!",
  "GOOOAAAL!"
]

var CONCEDED_LINES = [
  "Oh no.",
  "Plenty of time.",
  "Heads up, lads."
]

function celebrationLine(event, seed) {
  return pickLine(event && event.conceded ? CONCEDED_LINES : CELEBRATION_LINES, seed)
}

// The scoring club's own colour, if it can be read on the bar; else its
// second colour, else the theme's accent. Conceding earns no colour at all.
function celebrationColor(event, palette) {
  if (event.conceded) return palette.foreground
  var readable = event.colors.filter(function (color) { return contrast(color, palette.background) >= 3 })
  return readable[0] || palette.accent
}

function luminance(hex) {
  var channels = [1, 3, 5].map(function (at) {
    var c = parseInt(hex.substr(at, 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

// WCAG contrast ratio, 1 to 21.
function contrast(a, b) {
  var la = luminance(a), lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// Synthesises the event a goal in `match` would produce, for the demo hook
// (`omarchy-shell atsokolas.kickoff celebrate`). Awards it to whoever is
// behind, because a leveller is more fun than a fourth for the winner.
function demoGoalEvent(match) {
  if (!match || !match.home || !match.away) {
    return {
      matchId: "demo", side: "home", team: "Kickoff FC", colors: [], opponent: "Real Nowhere",
      homeName: "Kickoff FC", awayName: "Real Nowhere", homeScore: 1, awayScore: 0,
      leagueName: "", headline: "GOAL · Kickoff FC 1-0 Real Nowhere",
      description: "Kickoff FC"
    }
  }
  var home = hasScore(match.home) ? Number(match.home.score) : 0
  var away = hasScore(match.away) ? Number(match.away.score) : 0
  var side = home > away ? "away" : "home"
  if (side === "home") home = home + 1
  else away = away + 1
  var snapshot = {}
  snapshot[String(match.id)] = {
    home: home, away: away, state: match.state,
    homeName: match.home.name, awayName: match.away.name,
    homeId: String(match.home.id), awayId: String(match.away.id),
    homeLogo: match.home.logo, awayLogo: match.away.logo,
    homeColors: match.home.colors, awayColors: match.away.colors,
    leagueName: match.leagueName || ""
  }
  var before = {}
  before[String(match.id)] = {
    home: side === "home" ? home - 1 : home,
    away: side === "away" ? away - 1 : away,
    state: match.state,
    homeName: match.home.name, awayName: match.away.name,
    homeId: String(match.home.id), awayId: String(match.away.id),
    homeLogo: match.home.logo, awayLogo: match.away.logo,
    homeColors: match.home.colors, awayColors: match.away.colors,
    leagueName: match.leagueName || ""
  }
  var events = scanGoals(before, snapshot, null)
  return events.length ? events[0] : null
}

// Short scoreline for the celebration caption: "Barcelona 2-1".
function goalCaption(event) {
  if (!event) return "GOAL!"
  var score = String(event.homeScore) + "-" + String(event.awayScore)
  return [event.scorer, [event.team, score].filter(Boolean).join(" ")].filter(Boolean).join(" · ")
}

function parseSearch(raw) {
  var parsed = parseJson(raw, FEED_LIMITS.search)
  var results = parsed.ok && parsed.value && parsed.value.results
  if (!Array.isArray(results)) return []
  var teams = []
  results.forEach(function (result) {
    (result.contents || []).forEach(function (item) {
      var id = (/~t:(\d+)$/.exec(String(item.uid || "")) || [])[1]
      if (!id || item.type !== "team" || item.sport !== "soccer") return
      teams.push({
        id: id,
        name: String(item.displayName || id),
        logo: crestUrl(item.image && item.image.default),
        leagueName: String(item.subtitle || "")
      })
    })
  })
  return teams
}

function parseTable(raw) {
  var parsed = parseJson(raw, FEED_LIMITS.league)
  if (!parsed.ok || !parsed.value || !Array.isArray(parsed.value.children))
    return { ok: false, error: parsed.error || "Unexpected table payload", rows: [] }
  var groups = parsed.value.children
  var rows = []
  groups.forEach(function (group) {
    var entries = (group.standings && group.standings.entries) || []
    var groupRows = entries.map(tableRow).sort(function (a, b) { return a.pos - b.pos })
    // MLS sends two conferences, each counting from 1; head each with its name.
    if (groups.length > 1 && groupRows.length) groupRows[0].heading = String(group.name || "")
    rows = rows.concat(groupRows)
  })
  return { ok: true, error: "", rows: rows }
}

function tableRow(entry) {
  var team = entry.team || {}
  var stats = {}
  ;(entry.stats || []).forEach(function (stat) { stats[stat.name] = stat.value })
  return {
    heading: "",
    pos: stats.rank,
    id: String(team.id || ""),
    name: String(team.shortDisplayName || team.displayName || ""),
    played: stats.gamesPlayed,
    gd: stats.pointDifferential,
    pts: stats.points,
    // Some arrive as "##B5E7CE".
    qualColor: String((entry.note && entry.note.color) || "").replace(/^#+/, "#")
  }
}

// The moments worth a line: goals, cards and half time. Shoot-out kicks are
// left out; they are not goals.
function normalizeEvent(event, homeId) {
  var kind = String((event.type && event.type.type) || "")
  var card = (/^(yellow|red)-card/.exec(kind) || [])[1] || ""
  var type = event.scoringPlay ? "Goal" : card ? "Card" : kind === "halftime" ? "Half" : ""
  if (!type || event.shootout) return null

  var names = (event.participants || []).map(function (p) { return String((p.athlete && p.athlete.displayName) || "") })
  var label = "HT"
  if (type === "Card") {
    card = card === "red" ? "Red" : "Yellow"
    label = card + " · " + (names[0] || "")
  } else if (type === "Goal") {
    label = names[0] || ""
    if (kind === "own-goal") label += " OG"
    else if (kind.indexOf("penalty") === 0) label += " (pen)"
    else if (names[1]) label += " (" + names[1] + ")"
  }
  return {
    type: type,
    clock: type === "Half" ? "HT" : String((event.clock && event.clock.displayValue) || ""),
    isHome: String((event.team && event.team.id) || "") === homeId,
    label: label,
    card: card
  }
}

var MATCH_STATS = [
  { name: "possessionPct", title: "Possession %" },
  { name: "totalShots", title: "Shots" },
  { name: "shotsOnTarget", title: "Shots on target" },
  { name: "wonCorners", title: "Corners" },
  { name: "foulsCommitted", title: "Fouls" },
  { name: "offsides", title: "Offsides" },
  { name: "saves", title: "Saves" }
]

function statValues(teams, homeAway) {
  var values = {}
  var side = sideOf(teams, homeAway)
  ;((side && side.statistics) || []).forEach(function (stat) { values[stat.name] = stat.displayValue })
  return values
}

function matchStats(boxscore) {
  var home = statValues(boxscore && boxscore.teams, "home")
  var away = statValues(boxscore && boxscore.teams, "away")
  return MATCH_STATS
    .filter(function (stat) { return home[stat.name] !== undefined && away[stat.name] !== undefined })
    .map(function (stat) { return { title: stat.title, home: home[stat.name], away: away[stat.name] } })
}

function parseMatchDetails(raw) {
  var parsed = parseJson(raw, FEED_LIMITS.details)
  var header = parsed.ok && parsed.value && parsed.value.header
  if (!header || !header.competitions || !header.competitions[0])
    return { ok: false, error: parsed.error || "Unexpected match payload", match: null }
  var league = header.league || {}
  var match = normalizeMatch(header.competitions[0], { id: String(league.id || ""), name: String(league.shortName || league.name || "") })
  match.clock = matchClock(match)
  match.events = (parsed.value.keyEvents || [])
    .map(function (event) { return normalizeEvent(event, match.home.id) })
    .filter(function (event) { return event !== null })
  match.stats = matchStats(parsed.value.boxscore)
  return { ok: true, error: "", match: match }
}

function initials(name) {
  var text = String(name || "").trim()
  if (!text) return "?"
  var parts = text.split(/\s+/)
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase()
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase()
}

function choiceSetting(value, fallback, choices) {
  var current = String(value === undefined || value === null ? fallback : value)
  return choices.indexOf(current) === -1 ? fallback : current
}

// ---- Flourishes -------------------------------------------------------
// Small bits of personality. Kept here (rather than inline in QML) so the
// Node tests can pin the wording and the rotation down.

var QUIET_LINES = [
  "No whistle yet. Boots on.",
  "The pitch is empty. For now.",
  "Grass is growing. That is about it.",
  "Quiet day. Bench yourself."
]

var EMPTY_DAY_LINES = [
  "Nothing on today. The nets are getting a rest.",
  "No fixtures. Somebody had to have a day off.",
  "Empty schedule. Go outside, the grass is real out there.",
  "Not a single kickoff. Suspicious."
]

// Deterministic pick, so a binding that re-evaluates does not flicker
// through the list. Callers pass a seed that only changes with the day.
function pickLine(lines, seed) {
  if (!lines || !lines.length) return ""
  var n = Math.abs(parseInt(seed, 10) || 0)
  return lines[n % lines.length]
}

// "home" / "away" for whoever is ahead, "" for level, upcoming, or unplayed.
// Live matches count: whoever leads right now is the one wearing the net.
function winnerSide(match) {
  if (!match) return ""
  if (match.state !== "finished" && match.state !== "live") return ""
  if (!hasScore(match.home) || !hasScore(match.away)) return ""
  var home = Number(match.home.score)
  var away = Number(match.away.score)
  if (!isFinite(home) || !isFinite(away)) return ""
  if (home === away) return ""
  return home > away ? "home" : "away"
}

function dayTally(leagues) {
  var matches = flattenMatches(leagues)
  var tally = { total: matches.length, live: 0, upcoming: 0, finished: 0 }
  for (var i = 0; i < matches.length; i++) {
    var state = matches[i].state
    if (state === "live") tally.live++
    else if (state === "upcoming") tally.upcoming++
    else if (state === "finished") tally.finished++
  }
  return tally
}

function plural(count, one, many) {
  return count === 1 ? one : String(count) + " " + many
}

function heroLine(opts) {
  var o = opts || {}
  if (o.error) return o.staleMinutes ? o.error + " · " + o.staleMinutes + "m old" : String(o.error)
  if (o.refreshing) return "Chasing the ball\u2026"
  var live = Math.max(0, parseInt(o.liveCount, 10) || 0)
  if (live === 1) return "One match live. Stay with it."
  if (live > 1) return String(live) + " matches live right now."
  var upcoming = Math.max(0, parseInt(o.upcomingCount, 10) || 0)
  if (upcoming > 0) return plural(upcoming, "One kickoff", "kickoffs") + " still to come."
  var finished = Math.max(0, parseInt(o.finishedCount, 10) || 0)
  if (finished > 0) return plural(finished, "One match", "matches") + " done and dusted."
  return pickLine(QUIET_LINES, o.seed)
}

function emptyDayLine(seed) {
  return pickLine(EMPTY_DAY_LINES, seed)
}

// The theme's palette from colors.toml: accent for what's live, red for
// what went wrong. The shell's Color singleton isn't reliably visible to
// third-party plugins, so Kickoff reads the file itself.
function parseColors(toml) {
  var out = {}
  var lines = String(toml || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/^\s*([a-z_]+)\s*=\s*"([^"]*)"/)
    if (m) out[m[1]] = m[2]
  }
  var hex = /^#[0-9a-fA-F]{6}$/
  if (!hex.test(out.foreground || "")) return null
  var fg = out.foreground.toLowerCase()
  var accent = hex.test(out.accent || "") ? out.accent.toLowerCase() : fg
  var background = hex.test(out.background || "") ? out.background.toLowerCase() : "#000000"
  return { foreground: fg, background: background, accent: accent, red: hex.test(out.red || "") ? out.red.toLowerCase() : accent }
}

if (typeof module !== "undefined") {
  module.exports = {
    parseColors: parseColors,
    API_BASE: API_BASE,
    SOCCER_GLYPH: SOCCER_GLYPH,
    BALL_GLYPH: BALL_GLYPH,
    NET_GLYPH: NET_GLYPH,
    APP_NAME: APP_NAME,
    FEATURED_LEAGUES: FEATURED_LEAGUES,
    pad2: pad2,
    dateKeyFromDate: dateKeyFromDate,
    parseDateKey: parseDateKey,
    shiftDateKey: shiftDateKey,
    dateHeading: dateHeading,
    matchesUrl: matchesUrl,
    matchDetailsUrl: matchDetailsUrl,
    leagueUrl: leagueUrl,
    fixturesUrl: fixturesUrl,
    parseFixtures: parseFixtures,
    upcomingMatches: upcomingMatches,
    whenLabel: whenLabel,
    hideSpoilers: hideSpoilers,
    matchdayBriefings: matchdayBriefings,
    staleMinutes: staleMinutes,
    celebrationColor: celebrationColor,
    searchUrl: searchUrl,
    leagueLogoUrl: leagueLogoUrl,
    matchPageUrl: matchPageUrl,
    curlCommand: curlCommand,
    crestUrl: crestUrl,
    crestName: crestName,
    crestCommand: crestCommand,
    CREST_LIMITS: CREST_LIMITS,
    FEED_LIMITS: FEED_LIMITS,
    FEED_TOO_LARGE_EXIT: FEED_TOO_LARGE_EXIT,
    openMatchCommand: openMatchCommand,
    notificationText: notificationText,
    toastCommand: toastCommand,
    parseJson: parseJson,
    parseMatches: parseMatches,
    normalizeMatch: normalizeMatch,
    flattenMatches: flattenMatches,
    parseIdList: parseIdList,
    arrayLike: arrayLike,
    featuredIds: featuredIds,
    isFollowed: isFollowed,
    toggleFollowed: toggleFollowed,
    involvedFollowed: involvedFollowed,
    filterLeagues: filterLeagues,
    pinFollowed: pinFollowed,
    compareMatches: compareMatches,
    matchOrderRank: matchOrderRank,
    PINNED_LEAGUE_ID: PINNED_LEAGUE_ID,
    followingMatches: followingMatches,
    liveMatches: liveMatches,
    matchClock: matchClock,
    hasScore: hasScore,
    scoreLabel: scoreLabel,
    compactScore: compactScore,
    barHeadline: barHeadline,
    scoreSnapshot: scoreSnapshot,
    goalEvents: goalEvents,
    scanGoals: scanGoals,
    celebrationEvents: celebrationEvents,
    fullTimeEvents: fullTimeEvents,
    fullTimeCaption: fullTimeCaption,
    demoFullTimeEvent: demoFullTimeEvent,
    celebrationLine: celebrationLine,
    goalCaption: goalCaption,
    demoGoalEvent: demoGoalEvent,
    parseSearch: parseSearch,
    parseTable: parseTable,
    parseMatchDetails: parseMatchDetails,
    normalizeEvent: normalizeEvent,
    initials: initials,
    choiceSetting: choiceSetting,
    pickLine: pickLine,
    winnerSide: winnerSide,
    dayTally: dayTally,
    heroLine: heroLine,
    emptyDayLine: emptyDayLine,
    kickoffLabel: kickoffLabel,
    matchState: matchState
  }
}
