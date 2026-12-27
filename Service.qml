import QtQuick
import Quickshell
import Quickshell.Io
import "Model.js" as Model

// One engine per shell. Every bar — one per monitor — reads this instance
// so the score feed is polled once, and goal toasts fire once.
Item {
  id: root

  property var shell: null
  property var settings: ({})
  property bool active: true

  readonly property string colorsPath: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme/colors.toml"
  property var palette: null

  // The day as the feed sent it; everything reads `leagues`, which keeps
  // unopened results out when spoiler-free is on.
  property var _feed: []
  property var revealedIds: ({})
  readonly property bool spoilerFree: setting("spoilerFree", false) === true
  readonly property var leagues: spoilerFree ? Model.hideSpoilers(_feed, followedTeams, revealedIds) : _feed
  property string dateKey: Model.dateKeyFromDate(new Date())
  property string todayKey: Model.dateKeyFromDate(new Date())
  property bool refreshing: false
  property bool refreshPending: false
  property string lastError: ""
  property date lastUpdated: new Date(0)
  // The wall clock, for countdowns and for noticing that scores have aged.
  property date now: new Date()
  readonly property int staleMinutes: Model.staleMinutes(lastUpdated.getTime(), now.getTime(), pollMs)

  // Followed club id -> { standing, matches } from its own schedule.
  property var clubs: ({})
  property var _clubQueue: []
  property string _clubId: ""
  property string _fixturesOutput: ""

  // Crest name -> its checked local file. The folder empties at logout.
  readonly property string crestDir: Quickshell.env("XDG_RUNTIME_DIR") + "/kickoff-crests"
  property var crests: ({})
  property var _crestAskedAt: ({})
  property var _crestQueue: []

  property var matchDetail: null
  property bool detailLoading: false
  property string detailError: ""

  property var table: ({ rows: [] })
  property string tableLeagueId: Model.FEATURED_LEAGUES[0].id
  property bool tableLoading: false
  property string tableError: ""

  // Fired for every goal the bar should celebrate. Distinct from the toast
  // path: toasts stay followed-clubs-only, this follows whatever the bar is
  // actually showing.
  signal goalScored(var event)
  // The whistle: a match the bar was showing has just finished.
  signal matchEnded(var event)

  // matchId -> timestamp, so a row that just scored can flash in the panel.
  property var goalFlashIds: ({})

  property var searchResults: []
  property string searchQuery: ""
  property bool searchLoading: false

  property var _previousScores: null
  property var _toastQueue: []
  property string _matchesOutput: ""
  property string _detailOutput: ""
  property string _tableOutput: ""
  property string _searchOutput: ""

  // Not the old "followedTeams" key: that held FotMob ids, which are other clubs here.
  readonly property var followedTeams: Model.parseIdList(setting("followedClubs", []))
  readonly property var featuredLeagueIds: Model.featuredIds(setting("featuredLeagueIds", []))
  readonly property bool notify: setting("notify", true) === true
  readonly property string matchesFilter: Model.choiceSetting(setting("matchesFilter", "featured"), "featured", ["featured", "all"])
  readonly property var visibleLeagues: Model.pinFollowed(
    Model.filterLeagues(leagues, featuredLeagueIds, followedTeams, matchesFilter), followedTeams)
  readonly property var followedMatches: Model.followingMatches(leagues, followedTeams)
  readonly property var live: Model.liveMatches(leagues)
  readonly property int liveCount: live.length
  readonly property var fixtures: Model.upcomingMatches(followedTeams.reduce(function(all, team) {
    return clubs[team.id] ? all.concat(clubs[team.id].matches) : all
  }, followedMatches), now.getTime())
  readonly property var headline: Model.barHeadline(leagues, followedTeams, fixtures[0], now.getTime(), staleMinutes)
  readonly property string barText: headline.text
  readonly property bool barLive: headline.live === true
  readonly property int pollMs: liveCount > 0 ? 20000 : 180000

  function setting(name, fallback) {
    var value = settings ? settings[name] : undefined
    return value === undefined || value === null ? fallback : value
  }

  function refreshMatches() {
    if (!active) return
    if (matchesProcess.running) {
      refreshPending = true
      return
    }
    refreshing = true
    todayKey = Model.dateKeyFromDate(new Date())
    _matchesOutput = ""
    matchesProcess.command = Model.curlCommand(Model.matchesUrl(dateKey), 15, Model.FEED_LIMITS.matches)
    matchesProcess.running = true
  }

  function setDateKey(key) {
    var next = String(key || Model.dateKeyFromDate(new Date()))
    if (next === dateKey) {
      refreshMatches()
      return
    }
    dateKey = next
    refreshMatches()
  }

  function shiftDate(days) {
    setDateKey(Model.shiftDateKey(dateKey, days))
  }

  function jumpToday() {
    setDateKey(Model.dateKeyFromDate(new Date()))
  }

  function refreshIfStale() {
    var stale = liveCount > 0 ? 15000 : 60000
    if (Date.now() - lastUpdated.getTime() > stale) refreshMatches()
  }

  function applyMatches(raw) {
    var parsed = Model.parseMatches(raw)
    if (!parsed.ok) {
      lastError = parsed.error || "Could not read matches"
      refreshing = false
      return
    }
    _feed = parsed.leagues
    var current = Model.scoreSnapshot(leagues)
    if (_previousScores) {
      if (notify)
        enqueueToasts(Model.goalEvents(_previousScores, current, followedTeams))
      var celebrations = Model.celebrationEvents(_previousScores, current, followedTeams)
      for (var c = 0; c < celebrations.length; c++) noteGoal(celebrations[c])
      var endings = Model.fullTimeEvents(_previousScores, current, followedTeams)
      for (var e = 0; e < endings.length; e++) matchEnded(endings[e])
    }
    _previousScores = current
    now = new Date()
    lastUpdated = now
    sendBriefing()
    lastError = ""
    refreshing = false
    if (refreshPending) {
      refreshPending = false
      Qt.callLater(refreshMatches)
    }
  }

  function refreshFixtures() {
    _clubQueue = followedTeams.map(function(team) { return team.id })
    if (!fixturesProcess.running) fetchNextClub()
  }

  function fetchNextClub() {
    if (!active || !_clubQueue.length) return
    _clubId = _clubQueue[0]
    _clubQueue = _clubQueue.slice(1)
    fixturesProcess.command = Model.curlCommand(Model.fixturesUrl(_clubId), 15, Model.FEED_LIMITS.fixtures)
    fixturesProcess.running = true
  }

  function applyFixtures(raw) {
    var club = Model.parseFixtures(raw)
    if (!club) return
    var next = Object.assign({}, clubs)
    next[_clubId] = club
    clubs = next
  }

  // Once a day, remembered on disk so a shell restart does not repeat it.
  function sendBriefing() {
    if (!active || !notify || dateKey !== todayKey || briefedDay.text() === todayKey) return
    var briefings = Model.matchdayBriefings(followedMatches, now.getTime())
    if (!briefings.length) return
    briefedDay.setText(todayKey)
    enqueueToasts(briefings)
  }

  function reveal(matchId) {
    var next = Object.assign({}, revealedIds)
    next[String(matchId)] = true
    revealedIds = next
  }

  function crestFile(url) {
    return crests[Model.crestName(url)] || ""
  }

  // Asks once for each crest; one that failed may be asked for again later.
  function wantCrest(url) {
    var name = Model.crestName(url)
    if (!name || crests[name]) return
    var askedAt = _crestAskedAt[name]
    if (askedAt ? Date.now() - askedAt < Model.CREST_LIMITS.retryMs
        : Object.keys(_crestAskedAt).length >= Model.CREST_LIMITS.count) return
    _crestAskedAt[name] = Date.now()
    _crestQueue.push(url)
    Qt.callLater(fetchCrests)
  }

  function fetchCrests() {
    if (crestProcess.running || !_crestQueue.length) return
    crestProcess.command = Model.crestCommand(crestDir, _crestQueue.splice(0, Model.CREST_LIMITS.batch))
    crestProcess.running = true
  }

  function applyCrests(names) {
    var next = Object.assign({}, crests)
    names.split("\n").filter(String).forEach(function(name) { next[name] = "file://" + crestDir + "/" + name })
    crests = next
  }

  function loadMatch(matchId) {
    var id = String(matchId || "")
    if (!id) return
    detailLoading = true
    detailError = ""
    matchDetail = matchDetail && String(matchDetail.id) === id ? matchDetail : null
    _detailOutput = ""
    detailsProcess.command = Model.curlCommand(Model.matchDetailsUrl(id), 15, Model.FEED_LIMITS.details)
    detailsProcess.running = true
  }

  function applyDetails(raw) {
    var parsed = Model.parseMatchDetails(raw)
    detailLoading = false
    if (!parsed.ok || !parsed.match) {
      detailError = parsed.error || "Could not read match"
      return
    }
    matchDetail = parsed.match
    detailError = ""
  }

  function loadTable(leagueId) {
    var id = String(leagueId || tableLeagueId)
    tableLeagueId = id
    tableLoading = true
    tableError = ""
    _tableOutput = ""
    tableProcess.command = Model.curlCommand(Model.leagueUrl(id), 18, Model.FEED_LIMITS.league)
    tableProcess.running = true
  }

  function applyTable(raw) {
    var parsed = Model.parseTable(raw)
    tableLoading = false
    if (!parsed.ok) {
      tableError = parsed.error || "Could not read table"
      return
    }
    table = parsed
    tableError = ""
  }

  function requestSearch(term) {
    searchQuery = String(term || "")
    if (searchQuery.replace(/^\s+|\s+$/g, "").length < 2) {
      searchResults = []
      searchLoading = false
      searchDebounce.stop()
      return
    }
    searchDebounce.restart()
  }

  function runSearch() {
    var term = String(searchQuery || "").replace(/^\s+|\s+$/g, "")
    if (term.length < 2) {
      searchResults = []
      searchLoading = false
      return
    }
    searchLoading = true
    _searchOutput = ""
    searchProcess.command = Model.curlCommand(Model.searchUrl(term), 8, Model.FEED_LIMITS.search)
    searchProcess.running = true
  }

  function applySearch(raw) {
    searchLoading = false
    searchResults = Model.parseSearch(raw)
  }

  function enqueueToasts(events) {
    if (!events || !events.length) return
    _toastQueue = _toastQueue.concat(events)
    if (!toastProcess.running) sendNextToast()
  }

  function sendNextToast() {
    if (!active || !notify || toastProcess.running || _toastQueue.length === 0) return
    toastProcess.command = Model.toastCommand(_toastQueue[0])
    _toastQueue = _toastQueue.slice(1)
    toastProcess.running = true
  }

  function noteGoal(event) {
    if (!event) return
    var flags = {}
    for (var key in goalFlashIds) flags[key] = goalFlashIds[key]
    flags[String(event.matchId)] = Date.now()
    goalFlashIds = flags
    goalFlashTimer.start()
    goalScored(event)
  }

  // Demo hook. Runs the real goal path — flash map, signal, bar animation —
  // against the first match on screen, so nothing about it is a special case.
  function demoGoal() {
    var matches = Model.flattenMatches(visibleLeagues)
    var event = Model.demoGoalEvent(matches.length ? matches[0] : null)
    if (event) noteGoal(event)
  }

  function demoFullTime() {
    var matches = Model.flattenMatches(visibleLeagues)
    var event = Model.demoFullTimeEvent(matches.length ? matches[0] : null, followedTeams)
    if (event) matchEnded(event)
  }

  function justScored(matchId) {
    return goalFlashIds[String(matchId || "")] !== undefined
  }

  Timer {
    id: goalFlashTimer
    interval: 5000
    repeat: true
    onTriggered: {
      var now = Date.now()
      var next = {}
      var any = false
      for (var key in root.goalFlashIds) {
        if (now - Number(root.goalFlashIds[key]) < 30000) {
          next[key] = root.goalFlashIds[key]
          any = true
        }
      }
      root.goalFlashIds = next
      if (!any) stop()
    }
  }

  function feedError(code) {
    // curl refuses a declared length over the cap with 63. A chunked body cut
    // off by head fails with a write error instead; either way nothing is parsed.
    return code === Model.FEED_TOO_LARGE_EXIT ? "The score feed sent too much" : "Could not reach the score feed"
  }

  function openMatch(matchId) {
    Quickshell.execDetached(Model.openMatchCommand(matchId))
  }

  Process {
    id: matchesProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._matchesOutput = text
    }
    onExited: function(code) {
      if (code !== 0) {
        root.lastError = root.feedError(code)
        root.refreshing = false
        if (root.refreshPending) {
          root.refreshPending = false
          Qt.callLater(root.refreshMatches)
        }
        return
      }
      root.applyMatches(root._matchesOutput)
    }
  }

  Process {
    id: fixturesProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._fixturesOutput = text
    }
    onExited: function(code) {
      if (code === 0) root.applyFixtures(root._fixturesOutput)
      Qt.callLater(root.fetchNextClub)
    }
  }

  onFollowedTeamsChanged: refreshFixtures()

  // Schedules move slowly; a club whose schedule is missing is asked for sooner.
  Timer {
    interval: root.followedTeams.every(function(team) { return root.clubs[team.id] !== undefined }) ? 3600000 : 60000
    running: root.active && root.followedTeams.length > 0
    repeat: true
    onTriggered: root.refreshFixtures()
  }

  FileView {
    id: briefedDay
    path: Quickshell.env("HOME") + "/.local/state/omarchy/kickoff/briefed"
    blockLoading: true
    printErrors: false
  }

  Process {
    id: crestProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyCrests(text)
    }
    onExited: Qt.callLater(root.fetchCrests)
  }

  Process {
    id: detailsProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._detailOutput = text
    }
    onExited: function(code) {
      if (code !== 0) {
        root.detailLoading = false
        root.detailError = root.feedError(code)
        return
      }
      root.applyDetails(root._detailOutput)
    }
  }

  Process {
    id: tableProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._tableOutput = text
    }
    onExited: function(code) {
      if (code !== 0) {
        root.tableLoading = false
        root.tableError = root.feedError(code)
        return
      }
      root.applyTable(root._tableOutput)
    }
  }

  Process {
    id: searchProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._searchOutput = text
    }
    onExited: function(code) {
      if (code !== 0) {
        root.searchLoading = false
        root.searchResults = []
        return
      }
      root.applySearch(root._searchOutput)
    }
  }

  Process {
    id: toastProcess
    onExited: function() { Qt.callLater(root.sendNextToast) }
  }

  Timer {
    id: searchDebounce
    interval: 280
    onTriggered: root.runSearch()
  }

  Timer {
    interval: root.pollMs
    running: root.active
    repeat: true
    triggeredOnStart: true
    onTriggered: root.refreshMatches()
  }

  // Tick the clock, and roll the selected day over at local midnight while the panel sits on Today.
  Timer {
    interval: 30000
    running: root.active
    repeat: true
    onTriggered: {
      root.now = new Date()
      var today = Model.dateKeyFromDate(root.now)
      if (root.todayKey === today) return
      var wasToday = root.dateKey === root.todayKey
      root.todayKey = today
      if (wasToday) root.setDateKey(today)
    }
  }

  FileView {
    path: root.colorsPath
    watchChanges: true
    printErrors: false
    onLoaded: root.palette = Model.parseColors(text())
    onLoadFailed: root.palette = null
    onFileChanged: reload()
  }
}
