const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Model = require("../Model.js")

const fixtures = path.join(__dirname, "fixtures")
const matchesRaw = fs.readFileSync(path.join(fixtures, "matches.json"), "utf8")

const matchRaw = fs.readFileSync(path.join(fixtures, "match.json"), "utf8")

const PREMIER_LEAGUE = { id: "700", name: "Premier League" }

function competition(state, homeScore, awayScore, shortDetail, completed) {
  const side = (homeAway, id, name, score) => ({ homeAway, score: String(score), team: {
    id, shortDisplayName: name, logo: "https://a.espncdn.com/i/teamlogos/soccer/500/" + id + ".png" } })
  return {
    id: "1", date: "2026-09-04T19:00Z",
    status: { type: { state, completed: completed === true, shortDetail } },
    competitors: [side("home", "359", "Arsenal", homeScore), side("away", "363", "Chelsea", awayScore)]
  }
}

test("dateKeyFromDate and shiftDateKey stay on local calendar days", () => {
  const d = new Date(2026, 8, 4)
  assert.equal(Model.dateKeyFromDate(d), "20260904")
  assert.equal(Model.shiftDateKey("20260904", 1), "20260905")
  assert.equal(Model.shiftDateKey("20260901", -1), "20260831")
  assert.equal(Model.dateHeading("20260904", "20260904"), "Today")
  assert.equal(Model.dateHeading("20260903", "20260904"), "Yesterday")
  assert.equal(Model.dateHeading("20260905", "20260904"), "Tomorrow")
  assert.match(Model.dateHeading("20260906", "20260904"), /Sep/)
})

test("every request goes to the feed's API", () => {
  assert.equal(Model.matchesUrl("20260904"), "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=1000&dates=20260904")
  assert.equal(Model.matchDetailsUrl("401878737"), "https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=401878737")
  assert.equal(Model.leagueUrl("700"), "https://site.api.espn.com/apis/v2/sports/soccer/eng.1/standings")
  assert.equal(Model.leagueUrl("nope"), "")
  assert.equal(Model.searchUrl("real madrid"), "https://site.api.espn.com/apis/search/v2?type=team&limit=20&query=real%20madrid")
  const curl = Model.curlCommand(Model.matchesUrl("20260904"), 12, 1000)
  assert.deepEqual(curl.slice(0, 2), ["bash", "-c"])
  assert.match(curl[2], /curl -fsS --compressed --max-time "\$1" --max-filesize "\$2"/)
  assert.match(curl[2], /Accept: application\/json/)
  assert.deepEqual(curl.slice(4), ["12", "1000", Model.matchesUrl("20260904")])
})

test("parseMatches groups the day's flat list by competition", () => {
  const parsed = Model.parseMatches(matchesRaw)
  assert.equal(parsed.ok, true)
  assert.ok(parsed.leagues.length >= 5)
  assert.equal(new Set(parsed.leagues.map(l => l.id)).size, parsed.leagues.length)
  const pl = parsed.leagues.find(l => l.id === "700")
  assert.equal(pl.name, "Premier League")
  const villa = pl.matches[0]
  assert.equal(villa.home.name, "Aston Villa")
  assert.equal(villa.away.name, "Leeds")
  assert.equal(villa.state, "finished")
  assert.equal(Model.scoreLabel(villa), "2 - 0")
  assert.equal(Model.matchClock(villa), "FT")
  assert.match(villa.home.logo, /soccer\/500\/362\.png$/)
  assert.equal(villa.timeTS, Date.UTC(2026, 11, 26, 12, 30))
  assert.equal(Model.parseMatches("{}").ok, false)
})

test("a competition's stage stays out of its name", () => {
  const event = { uid: "s:600~l:2466~e:1", competitions: [Object.assign(competition("pre", 0, 0, "Scheduled"), { altGameNote: "AFC Champions League Two, Group D" })] }
  assert.equal(Model.parseMatches(JSON.stringify({ events: [event] })).leagues[0].name, "AFC Champions League Two")
})

test("match state, clock and score follow the feed's status", () => {
  const read = (...args) => Model.normalizeMatch(competition(...args), PREMIER_LEAGUE)
  const live = read("in", 1, 0, "67'")
  assert.equal(live.state, "live")
  assert.equal(Model.matchClock(live), "67'")
  assert.equal(live.home.score, 1)
  assert.equal(Model.matchClock(read("in", 1, 0, "HT")), "HT")
  // The feed says 0-0 for games that never started.
  const upcoming = read("pre", 0, 0, "Scheduled")
  assert.equal(upcoming.state, "upcoming")
  assert.equal(upcoming.home.score, null)
  const off = read("post", 0, 0, "Postponed", false)
  assert.equal(off.state, "cancelled")
  assert.equal(off.away.score, null)
  assert.equal(Model.matchClock(off), "Postponed")
  assert.equal(read("post", 2, 1, "FT", true).state, "finished")
})

test("filterLeagues keeps featured competitions and followed-team leagues", () => {
  const parsed = Model.parseMatches(matchesRaw)
  const featured = Model.filterLeagues(parsed.leagues, [700, 740], [], "featured")
  const names = featured.map(l => l.name)
  assert.ok(names.indexOf("Premier League") !== -1)
  assert.ok(names.indexOf("LaLiga") !== -1)
  assert.equal(featured.length, 2)

  const mls = parsed.leagues.find(l => l.id === "770")
  const withFollow = Model.filterLeagues(parsed.leagues, [700], [{ id: mls.matches[0].home.id }], "featured")
  assert.ok(withFollow.some(l => l.name === "MLS"))
})

test("barHeadline prefers a followed live match and otherwise counts LIVE", () => {
  const match = Model.normalizeMatch(competition("in", 1, 0, "67'"), PREMIER_LEAGUE)
  const other = Object.assign({}, match, { id: "2", home: { id: "5", name: "Roma", score: 0 }, away: { id: "6", name: "Lazio", score: 0 } })
  const leagues = [{ id: "700", matches: [match, other] }]
  assert.equal(Model.barHeadline(leagues, []).text, "LIVE 2")
  const followed = Model.barHeadline(leagues, [{ id: "359" }])
  assert.equal(followed.live, true)
  assert.equal(followed.text, "Arsenal 1-0 Chelsea  67'")
})

test("goalEvents fire only for followed teams when the score increases", () => {
  const snapshot = (home, away) => Model.scoreSnapshot([{ matches: [Model.normalizeMatch(competition("in", home, away, "67'"), PREMIER_LEAGUE)] }])
  const previous = snapshot(1, 0)
  const current = snapshot(2, 0)

  assert.deepEqual(Model.goalEvents(previous, current, []), [])
  const events = Model.goalEvents(previous, current, [{ id: "359", name: "Arsenal" }])
  assert.equal(events.length, 1)
  assert.match(events[0].headline, /GOAL/)
  assert.match(events[0].headline, /2-0/)
  assert.match(events[0].description, /Arsenal/)
})

test("toggleFollowed adds and removes a team without duplicates", () => {
  const arsenal = { id: "359", name: "Arsenal", logo: "crest.png" }
  const once = Model.toggleFollowed([], arsenal)
  assert.equal(once.length, 1)
  assert.deepEqual(once[0], arsenal)
  const twice = Model.toggleFollowed(once, arsenal)
  assert.equal(twice.length, 0)
  const fromString = Model.parseIdList("9825,8455")
  assert.equal(fromString.length, 2)
  assert.equal(Model.isFollowed(fromString, "8455"), true)
})

test("parseSearch keeps football clubs and tells namesakes apart", () => {
  const team = (id, name, subtitle, sport) => ({ uid: "s:600~t:" + id, type: "team", sport, displayName: name, subtitle,
    image: { default: "https://a.espncdn.com/i/teamlogos/soccer/500/" + id + ".png" } })
  const teams = Model.parseSearch(JSON.stringify({ results: [
    { type: "team", contents: [team(86, "Real Madrid", "LALIGA", "soccer"), team(21128, "Real Madrid", "Liga F", "soccer"), team(9, "Real Madrid", "EuroLeague", "basketball")] },
    { type: "article", contents: [{ type: "article", uid: "x" }] }
  ] }))
  assert.deepEqual(teams.map(t => [t.id, t.name, t.leagueName]), [["86", "Real Madrid", "LALIGA"], ["21128", "Real Madrid", "Liga F"]])
  assert.match(teams[0].logo, /soccer\/500\/86\.png$/)
  assert.deepEqual(Model.parseSearch("{}"), [])
})

function standing(name, rank, points) {
  const stats = { rank, points, gamesPlayed: 16, pointDifferential: 14 }
  return { team: { shortDisplayName: name }, note: { color: "##81D6AC" }, stats: Object.keys(stats).map(k => ({ name: k, value: stats[k] })) }
}

test("parseTable reads the standings in rank order", () => {
  const table = Model.parseTable(JSON.stringify({ children: [
    { name: "2026-27 Premier League", standings: { entries: [standing("Man City", 2, 35), standing("Arsenal", 1, 37)] } }
  ] }))
  assert.equal(table.ok, true)
  assert.deepEqual(table.rows[0], { heading: "", pos: 1, name: "Arsenal", played: 16, gd: 14, pts: 37, qualColor: "#81D6AC" })
  assert.equal(table.rows[1].name, "Man City")
  assert.equal(Model.parseTable("{}").ok, false)
})

test("a table in several groups heads each one", () => {
  const table = Model.parseTable(JSON.stringify({ children: [
    { name: "Eastern Conference", standings: { entries: [standing("B", 2, 1), standing("A", 1, 2)] } },
    { name: "Western Conference", standings: { entries: [standing("C", 1, 3)] } }
  ] }))
  assert.deepEqual(table.rows.map(r => [r.heading, r.name]), [["Eastern Conference", "A"], ["", "B"], ["Western Conference", "C"]])
})

test("parseMatchDetails keeps goals, cards, half time and top stats", () => {
  const { ok, match } = Model.parseMatchDetails(matchRaw)
  assert.equal(ok, true)
  assert.equal(match.leagueName, "Premier League")
  assert.equal(match.home.name, "Aston Villa")
  assert.equal(match.away.score, 0)
  assert.equal(match.clock, "FT")
  assert.deepEqual(match.events.slice(0, 4), [
    { type: "Goal", clock: "16'", isHome: true, label: "Nicolas Jackson (Johan Manzambi)", card: "" },
    { type: "Card", clock: "23'", isHome: false, label: "Yellow · Melvin Bard", card: "Yellow" },
    { type: "Goal", clock: "28'", isHome: true, label: "Ilia Gruev OG", card: "" },
    { type: "Card", clock: "31'", isHome: true, label: "Yellow · Matty Cash", card: "Yellow" }
  ])
  assert.equal(match.events.filter(e => e.type === "Half").length, 1)
  assert.deepEqual(match.stats[0], { title: "Possession %", home: "58.9", away: "41.1" })
  assert.equal(Model.parseMatchDetails("{}").ok, false)
})

test("penalties and red cards are marked, shoot-out kicks are not goals", () => {
  const event = (type, extra) => Object.assign({ type: { type }, clock: { displayValue: "32'" }, team: { id: "1" }, participants: [{ athlete: { displayName: "Hugo" } }] }, extra)
  assert.equal(Model.normalizeEvent(event("penalty---scored", { scoringPlay: true }), "1").label, "Hugo (pen)")
  assert.equal(Model.normalizeEvent(event("red-card"), "2").card, "Red")
  assert.equal(Model.normalizeEvent(event("penalty---scored", { scoringPlay: true, shootout: true }), "1"), null)
  assert.equal(Model.normalizeEvent(event("substitution"), "1"), null)
})

test("toastCommand identifies as Kickoff and guards leading dashes", () => {
  const command = Model.toastCommand("-Liverpool score", "Premier League", 9)
  assert.equal(command[0], "omarchy-notification-send")
  assert.ok(command.indexOf("Kickoff") !== -1)
  assert.ok(command.some(part => String(part).indexOf("\u2060") === 0))
  assert.ok(command.indexOf("-r") !== -1)
})

test("winnerSide marks the leader in live and finished games only", () => {
  assert.equal(Model.winnerSide({ state: "live", home: { score: 2 }, away: { score: 1 } }), "home")
  assert.equal(Model.winnerSide({ state: "finished", home: { score: 0 }, away: { score: 3 } }), "away")
  assert.equal(Model.winnerSide({ state: "live", home: { score: 1 }, away: { score: 1 } }), "")
  assert.equal(Model.winnerSide({ state: "upcoming", home: { score: null }, away: { score: null } }), "")
  assert.equal(Model.winnerSide({ state: "cancelled", home: { score: 1 }, away: { score: 0 } }), "")
  assert.equal(Model.winnerSide(null), "")
})

test("dayTally counts matches by state across leagues", () => {
  const leagues = [
    { matches: [{ state: "live" }, { state: "finished" }] },
    { matches: [{ state: "upcoming" }, { state: "upcoming" }, { state: "cancelled" }] }
  ]
  const tally = Model.dayTally(leagues)
  assert.equal(tally.total, 5)
  assert.equal(tally.live, 1)
  assert.equal(tally.upcoming, 2)
  assert.equal(tally.finished, 1)
})

test("heroLine prefers errors, then live, then what is left of the day", () => {
  assert.equal(Model.heroLine({ error: "Could not reach the score feed", liveCount: 3 }), "Could not reach the score feed")
  assert.equal(Model.heroLine({ refreshing: true, liveCount: 3 }), "Chasing the ball\u2026")
  assert.equal(Model.heroLine({ liveCount: 1 }), "One match live. Stay with it.")
  assert.equal(Model.heroLine({ liveCount: 4 }), "4 matches live right now.")
  assert.equal(Model.heroLine({ liveCount: 0, upcomingCount: 1 }), "One kickoff still to come.")
  assert.equal(Model.heroLine({ liveCount: 0, upcomingCount: 6 }), "6 kickoffs still to come.")
  assert.equal(Model.heroLine({ liveCount: 0, upcomingCount: 0, finishedCount: 1 }), "One match done and dusted.")
  assert.ok(Model.heroLine({ seed: 20260905 }).length > 0)
})

test("line rotation is stable for a given seed and wraps", () => {
  const lines = ["a", "b", "c"]
  assert.equal(Model.pickLine(lines, 4), "b")
  assert.equal(Model.pickLine(lines, 4), "b")
  assert.equal(Model.pickLine(lines, -1), "b")
  assert.equal(Model.pickLine([], 3), "")
  assert.equal(Model.emptyDayLine(20260905), Model.emptyDayLine(20260905))
})

test("parseIdList accepts QML array wrappers and never shreds a stringified object", () => {
  // QML hands settings arrays over as objects that fail Array.isArray.
  const wrapper = { length: 2, 0: { id: "8634", name: "Barcelona" }, 1: { id: "8669", name: "Coventry City" } }
  const teams = Model.parseIdList(wrapper)
  assert.equal(teams.length, 2)
  assert.equal(teams[0].id, "8634")
  assert.equal(teams[1].name, "Coventry City")

  assert.deepEqual(Model.parseIdList("[object V4ReferenceObject]"), [])
  assert.deepEqual(Model.parseIdList([]), [])
  assert.equal(Model.parseIdList("47, 87").length, 2)
  assert.equal(Model.parseIdList('["47","87"]').length, 2)
  assert.equal(Model.parseIdList(47)[0].id, "47")
})

const SNAP_BEFORE = {
  "1": { home: 0, away: 0, state: "live", homeName: "Barcelona", awayName: "Sevilla", homeId: "8634", awayId: "9", leagueName: "LaLiga" },
  "2": { home: 1, away: 1, state: "live", homeName: "Leeds", awayName: "Brighton", homeId: "7", awayId: "8", leagueName: "Premier League" }
}
const SNAP_AFTER = {
  "1": { home: 1, away: 0, state: "live", homeName: "Barcelona", awayName: "Sevilla", homeId: "8634", awayId: "9", leagueName: "LaLiga" },
  "2": { home: 1, away: 2, state: "live", homeName: "Leeds", awayName: "Brighton", homeId: "7", awayId: "8", leagueName: "Premier League" }
}

test("celebrationEvents narrows to followed clubs, or opens up when none are followed", () => {
  const followed = Model.celebrationEvents(SNAP_BEFORE, SNAP_AFTER, [{ id: "8634", name: "Barcelona" }])
  assert.equal(followed.length, 1)
  assert.equal(followed[0].team, "Barcelona")
  assert.equal(followed[0].side, "home")

  const all = Model.celebrationEvents(SNAP_BEFORE, SNAP_AFTER, [])
  assert.equal(all.length, 2)
  const brighton = all.find(e => e.team === "Brighton")
  assert.equal(brighton.side, "away")
  assert.equal(brighton.homeScore, 1)
  assert.equal(brighton.awayScore, 2)

  assert.deepEqual(Model.celebrationEvents(null, SNAP_AFTER, []), [])
})

test("goal events carry the scoreline the caption needs", () => {
  const [event] = Model.celebrationEvents(SNAP_BEFORE, SNAP_AFTER, [{ id: "8634" }])
  assert.equal(Model.goalCaption(event), "Barcelona 1-0")
  assert.equal(Model.goalCaption(null), "GOAL!")
  assert.match(event.headline, /^GOAL · Barcelona 1-0 Sevilla$/)
})

test("demoGoalEvent awards the goal to whoever is behind", () => {
  const trailing = Model.demoGoalEvent({
    id: "77", state: "live", leagueName: "Serie A",
    home: { id: "1", name: "Roma", score: 2 },
    away: { id: "2", name: "Lazio", score: 0 }
  })
  assert.equal(trailing.team, "Lazio")
  assert.equal(trailing.homeScore, 2)
  assert.equal(trailing.awayScore, 1)

  const level = Model.demoGoalEvent({
    id: "78", state: "upcoming", leagueName: "",
    home: { id: "1", name: "Roma", score: null },
    away: { id: "2", name: "Lazio", score: null }
  })
  assert.equal(level.team, "Roma")
  assert.equal(level.homeScore, 1)

  const fallback = Model.demoGoalEvent(null)
  assert.equal(fallback.matchId, "demo")
  assert.ok(Model.goalCaption(fallback).length > 0)
})

test("celebrationLine is stable per goal and cycles through the shouts", () => {
  assert.equal(Model.celebrationLine(3), Model.celebrationLine(3))
  const shouts = new Set([0, 1, 2, 3, 4, 5].map(n => Model.celebrationLine(n)))
  assert.equal(shouts.size, 6)
  assert.equal(Model.celebrationLine(6), Model.celebrationLine(0))
})

const DAY = () => ([
  { id: "47", name: "Premier League", country: "ENG", matches: [
    { id: "a", state: "upcoming", timeTS: 300, leagueId: "47", home: { id: "1", name: "Man City" }, away: { id: "8669", name: "Coventry" } },
    { id: "b", state: "upcoming", timeTS: 100, leagueId: "47", home: { id: "2", name: "Leeds" }, away: { id: "3", name: "Brighton" } }
  ]},
  { id: "87", name: "LaLiga", country: "ESP", matches: [
    { id: "c", state: "live", timeTS: 900, leagueId: "87", home: { id: "8634", name: "Barcelona" }, away: { id: "4", name: "Sevilla" } }
  ]}
])

test("pinFollowed lifts followed clubs into a group at the top", () => {
  const out = Model.pinFollowed(DAY(), [{ id: "8634" }, { id: "8669" }])
  assert.equal(out[0].id, Model.PINNED_LEAGUE_ID)
  assert.equal(out[0].pinned, true)
  // Live first, then the upcoming one.
  assert.deepEqual(out[0].matches.map(m => m.id), ["c", "a"])
})

test("pinFollowed takes lifted matches out of their league, and drops emptied leagues", () => {
  const out = Model.pinFollowed(DAY(), [{ id: "8634" }, { id: "8669" }])
  const names = out.map(l => l.name)
  assert.deepEqual(names, ["YOUR CLUBS", "Premier League"])
  // "a" moved up, "b" stayed put, LaLiga had nothing left so it is gone.
  assert.deepEqual(out[1].matches.map(m => m.id), ["b"])
  assert.equal(names.indexOf("LaLiga"), -1)
})

test("pinFollowed leaves the day alone when there is nothing to pin", () => {
  const day = DAY()
  assert.equal(Model.pinFollowed(day, []), day, "no followed clubs returns the same array")
  const noFixtures = Model.pinFollowed(day, [{ id: "999999" }])
  assert.deepEqual(noFixtures.map(l => l.name), ["Premier League", "LaLiga"])
  assert.equal(noFixtures[0].matches.length, 2)
})

test("pinFollowed does not mutate the leagues it was given", () => {
  const day = DAY()
  Model.pinFollowed(day, [{ id: "8669" }])
  assert.deepEqual(day[0].matches.map(m => m.id), ["a", "b"])
  assert.equal(day.length, 2)
})

test("compareMatches ranks live over upcoming over finished, then by kickoff", () => {
  const live = { state: "live", timeTS: 900 }
  const soon = { state: "upcoming", timeTS: 100 }
  const later = { state: "upcoming", timeTS: 500 }
  const done = { state: "finished", timeTS: 10 }
  const off = { state: "cancelled", timeTS: 5 }
  const sorted = [done, later, off, live, soon].sort(Model.compareMatches)
  assert.deepEqual(sorted, [live, soon, later, done, off])
})

test("only featured competitions have a crest to fetch", () => {
  assert.equal(Model.leagueLogoUrl("followed"), "")
  assert.equal(Model.leagueLogoUrl("3914"), "")
  assert.match(Model.leagueLogoUrl("700"), /leaguelogos\/soccer\/500\/23\.png$/)
})

test("goal events carry the scoring club's crest", () => {
  const before = { 1: { home: 0, away: 0, state: "live", homeName: "Arsenal", awayName: "Chelsea", homeId: "9825", awayId: "8455", homeLogo: "a.png", awayLogo: "c.png" } }
  const after = { 1: { home: 0, away: 1, state: "live", homeName: "Arsenal", awayName: "Chelsea", homeId: "9825", awayId: "8455", homeLogo: "a.png", awayLogo: "c.png" } }
  const [goal] = Model.celebrationEvents(before, after, [])
  assert.equal(goal.teamLogo, "c.png")
  assert.equal(goal.team, "Chelsea")
})

test("the whistle blows once, when a shown match goes from live to finished", () => {
  const row = { home: 2, away: 1, homeName: "Arsenal", awayName: "Chelsea", homeId: "9825", awayId: "8455", leagueName: "Premier League" }
  const live = { 1: Object.assign({ state: "live" }, row) }
  const done = { 1: Object.assign({ state: "finished" }, row) }
  assert.equal(Model.fullTimeEvents(live, done, []).length, 1)
  assert.equal(Model.fullTimeEvents(done, done, []).length, 0)
  assert.equal(Model.fullTimeEvents(live, live, []).length, 0)
  // An upcoming match cancelled straight to finished never blew a whistle.
  assert.equal(Model.fullTimeEvents({ 1: Object.assign({ state: "upcoming" }, row) }, done, []).length, 0)
  // Following a club narrows it to their matches.
  assert.equal(Model.fullTimeEvents(live, done, ["8455"]).length, 1)
  assert.equal(Model.fullTimeEvents(live, done, ["1"]).length, 0)
  const [event] = Model.fullTimeEvents(live, done, ["8455"])
  assert.equal(event.headline, "FT · Arsenal 2-1 Chelsea")
  assert.equal(event.winner, "home")
  assert.equal(event.mine, "away")
})

test("the whistle's caption gives a followed club a verdict and a neutral the score", () => {
  const base = { homeScore: 2, awayScore: 1, winner: "home" }
  assert.equal(Model.fullTimeCaption(Object.assign({ mine: "home" }, base)), "THAT'S THE WIN 2-1")
  assert.equal(Model.fullTimeCaption(Object.assign({ mine: "away" }, base)), "NEXT TIME 2-1")
  assert.equal(Model.fullTimeCaption({ homeScore: 1, awayScore: 1, winner: "", mine: "home" }), "HONOURS EVEN 1-1")
  assert.equal(Model.fullTimeCaption(Object.assign({ mine: "" }, base)), "FT 2-1")
  assert.equal(Model.fullTimeCaption(null), "FULL TIME")
})

test("demoFullTimeEvent ends whatever is on screen, or a made-up match", () => {
  const made = Model.demoFullTimeEvent(null, [])
  assert.equal(made.headline, "FT · Kickoff FC 2-1 Real Nowhere")
  const match = Model.normalizeMatch(competition("in", 1, 0, "67'"), PREMIER_LEAGUE)
  const real = Model.demoFullTimeEvent(match, ["359"])
  assert.equal(real.mine, "home")
  assert.equal(real.winner, "home")
  assert.equal(Model.fullTimeCaption(real), "THAT'S THE WIN 1-0")
})

test("the theme's accent and red are read from colors.toml", () => {
  const c = Model.parseColors('accent = "#7AA2F7"\nforeground = "#a9b1d6"\nred = "#f7768e"\n')
  assert.deepEqual(c, { foreground: "#a9b1d6", accent: "#7aa2f7", red: "#f7768e" })
  assert.equal(Model.parseColors('foreground = "#a9b1d6"').accent, "#a9b1d6")
  assert.equal(Model.parseColors(""), null)
})
