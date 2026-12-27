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
  league: 2 * 1024 * 1024,
  search: 512 * 1024
}
// curl's exit code when --max-filesize refuses a declared length.
var FEED_TOO_LARGE_EXIT = 63
var toastReplaceWindowMs = 10 * 60 * 1000
var toastAppName = APP_NAME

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

function dateHeading(key, todayKey) {
  var current = String(key || "")
  var today = String(todayKey || "")
  if (current && current === today) return "Today"
  if (current && current === shiftDateKey(today, -1)) return "Yesterday"
  if (current && current === shiftDateKey(today, 1)) return "Tomorrow"
  var d = parseDateKey(current)
  if (!d) return current
  var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  return days[d.getDay()] + " " + d.getDate() + " " + months[d.getMonth()]
}

function matchesUrl(dateKey) {
  return SOCCER_BASE + "/scoreboard?limit=1000&dates=" + encodeURIComponent(String(dateKey || ""))
}

function matchDetailsUrl(matchId) {
  return SOCCER_BASE + "/summary?event=" + encodeURIComponent(String(matchId || ""))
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
function crestUrl(value) {
  var url = String(value || "")
  if (url.indexOf(IMAGE_HOST + "/") !== 0) return ""
  var path = url.slice(IMAGE_HOST.length)
  if (!/^\/[A-Za-z0-9_\/.-]{1,120}\.png$/.test(path) || path.indexOf("..") !== -1) return ""
  return IMAGE_HOST + "/combiner/i?w=96&h=96&img=" + path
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

function openMatchCommand(matchId) {
  return ["xdg-open", matchPageUrl(matchId)]
}

function notificationText(text) {
  var value = String(text || "").replace(/\s+/g, " ").trim()
  if (value.length > 180) value = value.substring(0, 177) + "…"
  return value.charAt(0) === "-" ? "\u2060" + value : value
}

function toastCommand(headline, description, replaceId) {
  var command = [
    "omarchy-notification-send",
    "--app-name", toastAppName,
    "-g", SOCCER_GLYPH,
    "-u", "normal",
    notificationText(headline)
  ]
  if (String(description || "") !== "") command.push(notificationText(description))
  command.push("-p")
  var id = Number(replaceId || 0)
  if (isFinite(id) && id > 0) command.push("-r", String(id))
  return command
}

function replaceableToastId(id, atMs, nowMs) {
  var value = Number(id || 0)
  if (!isFinite(value) || value <= 0) return 0
  return Number(nowMs) - Number(atMs || 0) > toastReplaceWindowMs ? 0 : value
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
  if (state === "live") return 0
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

function barHeadline(leagues, followed) {
  var matches = flattenMatches(leagues)
  var followedList = parseIdList(followed)
  var liveFollowed = []
  var liveAll = []
  var nextFollowed = null
  for (var i = 0; i < matches.length; i++) {
    var m = matches[i]
    var mine = involvedFollowed(m, followedList)
    if (m.state === "live") {
      liveAll.push(m)
      if (mine) liveFollowed.push(m)
    } else if (m.state === "upcoming" && mine) {
      if (!nextFollowed || Number(m.timeTS || 0) < Number(nextFollowed.timeTS || 0)) nextFollowed = m
    }
  }

  function line(match) {
    return match.home.name + " " + compactScore(match) + " " + match.away.name + "  " + matchClock(match)
  }

  if (liveFollowed.length === 1)
    return { text: line(liveFollowed[0]), live: true, count: 1, matchId: liveFollowed[0].id }
  if (liveFollowed.length > 1)
    return { text: "LIVE " + liveFollowed.length, live: true, count: liveFollowed.length, matchId: liveFollowed[0].id }
  if (followedList.length === 0 && liveAll.length === 1)
    return { text: line(liveAll[0]), live: true, count: 1, matchId: liveAll[0].id }
  if (followedList.length === 0 && liveAll.length > 1)
    return { text: "LIVE " + liveAll.length, live: true, count: liveAll.length, matchId: liveAll[0].id }
  if (nextFollowed)
    return { text: nextFollowed.home.name + " vs " + nextFollowed.away.name + "  " + kickoffLabel(nextFollowed.utcTime), live: false, count: 0, matchId: nextFollowed.id }
  if (liveAll.length)
    return { text: "LIVE " + liveAll.length, live: true, count: liveAll.length, matchId: liveAll[0].id }
  return { text: APP_NAME, live: false, count: 0, matchId: "" }
}

function scoreSnapshot(leagues) {
  var map = {}
  var matches = flattenMatches(leagues)
  for (var i = 0; i < matches.length; i++) {
    var m = matches[i]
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
      leagueName: m.leagueName || ""
    }
  }
  return map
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
    events.push({
      matchId: String(id),
      side: side,
      team: team,
      teamLogo: homeUp ? now.homeLogo : now.awayLogo,
      opponent: homeUp ? now.awayName : now.homeName,
      homeName: now.homeName,
      awayName: now.awayName,
      homeScore: Number(now.home),
      awayScore: Number(now.away),
      leagueName: now.leagueName || "",
      headline: "GOAL · " + now.homeName + " " + now.home + "-" + now.away + " " + now.awayName,
      description: team + (now.leagueName ? " · " + now.leagueName : "")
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

function celebrationLine(seed) {
  return pickLine(CELEBRATION_LINES, seed)
}

// Synthesises the event a goal in `match` would produce, for the demo hook
// (`omarchy-shell atsokolas.kickoff celebrate`). Awards it to whoever is
// behind, because a leveller is more fun than a fourth for the winner.
function demoGoalEvent(match) {
  if (!match || !match.home || !match.away) {
    return {
      matchId: "demo", side: "home", team: "Kickoff FC", opponent: "Real Nowhere",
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
    leagueName: match.leagueName || ""
  }
  var events = scanGoals(before, snapshot, null)
  return events.length ? events[0] : null
}

// Short scoreline for the celebration caption: "Barcelona 2-1".
function goalCaption(event) {
  if (!event) return "GOAL!"
  var score = String(event.homeScore) + "-" + String(event.awayScore)
  var team = String(event.team || "").trim()
  return team ? team + " " + score : score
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
  if (o.error) return String(o.error)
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
  return { foreground: fg, accent: accent, red: hex.test(out.red || "") ? out.red.toLowerCase() : accent }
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
    searchUrl: searchUrl,
    leagueLogoUrl: leagueLogoUrl,
    matchPageUrl: matchPageUrl,
    curlCommand: curlCommand,
    crestUrl: crestUrl,
    FEED_LIMITS: FEED_LIMITS,
    FEED_TOO_LARGE_EXIT: FEED_TOO_LARGE_EXIT,
    openMatchCommand: openMatchCommand,
    notificationText: notificationText,
    toastCommand: toastCommand,
    replaceableToastId: replaceableToastId,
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
