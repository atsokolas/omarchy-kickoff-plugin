import QtQuick
import Quickshell
import Quickshell.Io
import "Model.js" as Model
import "Provider.js" as Provider

// One engine per shell. Every bar — one per monitor — reads this instance
// so the score feed is polled once, and goal toasts fire once.
Item {
  id: root

  property var shell: null
  property var settings: ({})
  property bool active: true

  readonly property string colorsPath: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme/colors.toml"
  property var palette: null

  property var leagues: []
  property string loadedDateKey: ""
  property string requestDateKey: ""
  property double clockNow: Date.now()
  property double retryAfterMs: 0
  property var teamCatalog: []
  property var featuredLeagues: Provider.FEATURED
  property bool catalogLoaded: false
  property string detailRequestId: ""
  property string detailWantedId: ""
  property string tableRequestId: ""
  property string _matchesErr: ""
  property string _detailErr: ""
  property string _tableErr: ""
  property string _catalogOutput: ""
  property string _catalogErr: ""
  property string _statsErr: ""
  property string dateKey: Model.dateKeyFromDate(new Date())
  property string todayKey: Model.dateKeyFromDate(new Date())
  property bool refreshing: false
  property bool refreshPending: false
  property string lastError: ""
  property date lastUpdated: new Date(0)

  property var matchDetail: null
  property bool detailLoading: false
  property string detailError: ""

  property var table: ({ name: "", rows: [] })
  property string tableLeagueId: "sp:24"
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
  property string _toastOutput: ""

  readonly property var followedTeams: Provider.resolveFollowed(Model.parseIdList(setting("followedTeams", [])), teamCatalog)
  readonly property var featuredLeagueIds: featuredLeagues
  readonly property bool notify: setting("notify", true) === true
  readonly property string matchesFilter: Model.choiceSetting(setting("matchesFilter", "featured"), "featured", ["featured", "all"])
  readonly property var visibleLeagues: Model.pinFollowed(
    Model.filterLeagues(loadedDateKey === dateKey ? leagues : [], featuredLeagueIds, followedTeams, matchesFilter), followedTeams)
  readonly property var followedMatches: Model.followingMatches(loadedDateKey === dateKey ? leagues : [], followedTeams)
  readonly property var live: Model.liveMatches(loadedDateKey === dateKey ? leagues : [])
  readonly property int liveCount: live.length
  readonly property var headline: Model.freshHeadline(Model.barHeadline(leagues, followedTeams), loadedDateKey, todayKey, lastUpdated.getTime(), clockNow, lastError, pollMs + 90000)
  readonly property bool dataStale: loadedDateKey !== dateKey || lastUpdated.getTime() <= 0 || lastError !== "" || clockNow - lastUpdated.getTime() > pollMs + 90000
  readonly property string freshness: loadedDateKey === dateKey && lastUpdated.getTime() > 0 ? ((lastError || clockNow - lastUpdated.getTime() > pollMs + 90000) ? "STALE · last checked " : "Checked ") + Qt.formatTime(lastUpdated, "hh:mm") + " · SportAPI" : "SportAPI · not yet updated"
  readonly property string barText: headline.text
  readonly property bool barLive: headline.live === true
  readonly property int pollMs: liveCount > 0 ? (Model.liveMatches(followedMatches).length > 0 ? 300000 : 900000) : 1800000

  function setting(name, fallback) {
    var value = settings ? settings[name] : undefined
    return value === undefined || value === null ? fallback : value
  }

  function refreshMatches() {
    if (!active || Date.now() < retryAfterMs) return
    if (matchesProcess.running) {
      refreshPending = true
      return
    }
    refreshing = true
    _matchesOutput = ""
    _matchesErr = ""
    requestDateKey = dateKey
    matchesProcess.command = Provider.command(Provider.matchesUrls(requestDateKey), 15, Model.FEED_LIMITS.matches)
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
    var stale = liveCount > 0 ? pollMs : 300000
    if (loadedDateKey !== dateKey || Date.now() - lastUpdated.getTime() > stale) refreshMatches()
  }

  function applyMatches(raw) {
    var parsed = Provider.parseMatches(raw, requestDateKey)
    if (requestDateKey !== dateKey) { finishMatches(); return }
    if (!parsed.ok) {
      lastError = parsed.error || "Could not read matches"
      finishMatches()
      return
    }
    teamCatalog = Provider.addTeams(teamCatalog, parsed.leagues)
    var current = Model.scoreSnapshot(parsed.leagues)
    if (_previousScores && loadedDateKey === dateKey && dateKey === todayKey && Date.now() - lastUpdated.getTime() <= pollMs + 90000) {
      if (notify)
        enqueueToasts(Model.goalEvents(_previousScores, current, followedTeams))
      var celebrations = Model.celebrationEvents(_previousScores, current, followedTeams)
      for (var c = 0; c < celebrations.length; c++) noteGoal(celebrations[c])
      var endings = Model.fullTimeEvents(_previousScores, current, followedTeams)
      for (var e = 0; e < endings.length; e++) matchEnded(endings[e])
    }
    _previousScores = current
    leagues = parsed.leagues
    loadedDateKey = requestDateKey
    lastUpdated = new Date()
    clockNow = Date.now()
    if (Date.now() >= retryAfterMs) lastError = ""
    if (!catalogLoaded && !catalogProcess.running) loadCatalog()
    finishMatches()
  }

  function finishMatches() {
    refreshing = false
    if (refreshPending) {
      refreshPending = false
      Qt.callLater(refreshMatches)
    }
  }

  function loadCatalog() {
    if (Date.now() < retryAfterMs) return
    _catalogOutput = ""
    _catalogErr = ""
    catalogProcess.command = Provider.command([Provider.CATALOG_URL], 15, 1024 * 1024)
    catalogProcess.running = true
  }

  function loadMatch(matchId) {
    var id = String(matchId || "")
    if (!Provider.numeric(id) || Date.now() < retryAfterMs) return
    detailWantedId = id
    if (detailsProcess.running) return
    detailRequestId = id
    detailLoading = true
    detailError = ""
    matchDetail = null
    _detailOutput = ""
    _detailErr = ""
    detailsProcess.command = Provider.command(Provider.detailUrls(id).slice(0,1), 15, Model.FEED_LIMITS.details)
    detailsProcess.running = true
  }

  function applyDetails(raw) {
    var parsed = Provider.parseDetails(raw, detailRequestId)
    if (!parsed.ok || !parsed.match) { detailError = parsed.error || "Could not read match"; return }
    parsed.match.clock = Model.matchClock(parsed.match)
    matchDetail = parsed.match
    detailError = ""
    if (matchDetail.started && !statsProcess.running && Date.now() >= retryAfterMs) {
      _statsOutput = ""
      _statsErr = ""
      statsRequestId = detailRequestId
      statsProcess.command = Provider.command(Provider.detailUrls(detailRequestId).slice(1), 15, Model.FEED_LIMITS.details)
      statsProcess.running = true
    }
  }

  property string _statsOutput: ""
  property string statsRequestId: ""
  function loadTable(leagueId) {
    var id = String(leagueId || tableLeagueId)
    if (!Provider.numeric(id) || Date.now() < retryAfterMs) return
    tableLeagueId = id
    if (tableProcess.running) return
    tableRequestId = id
    tableLoading = true
    tableError = ""
    table = { name: "", rows: [] }
    _tableOutput = ""
    _tableErr = ""
    tableProcess.command = Provider.command(Provider.tableUrls(id), 18, Model.FEED_LIMITS.league)
    tableProcess.running = true
  }

  function applyTable(raw) {
    var parsed = Provider.parseTable(raw, tableRequestId)
    if (!parsed.ok) { tableError = parsed.error || "Could not read table"; return }
    table = parsed
    var seen = {}
    var next = teamCatalog.slice()
    for (var i=0;i<next.length;i++) seen[next[i].id]=true
    for (var j=0;j<parsed.rows.length;j++) {
      var r = parsed.rows[j]
      if (!seen[r.id]) { next.push({id:r.id,name:r.longName,leagueId:tableRequestId,leagueName:parsed.name});seen[r.id]=true }
    }
    teamCatalog = next
  }

  function requestSearch(term) {
    searchQuery = String(term || "")
    searchResults = Provider.search(teamCatalog, searchQuery)
    searchLoading = false
  }

  onTeamCatalogChanged: searchResults = Provider.search(teamCatalog, searchQuery)

  function enqueueToasts(events) {
    if (!events || !events.length) return
    _toastQueue = _toastQueue.concat(events)
    if (!toastProcess.running) sendNextToast()
  }

  function sendNextToast() {
    if (!active || !notify || toastProcess.running || _toastQueue.length === 0) return
    var event = _toastQueue[0]
    _toastQueue = _toastQueue.slice(1)
    _toastOutput = ""
    toastProcess.command = Model.toastCommand(event.headline, event.description, 0)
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

  function feedError(code, stderr) {
    var error = Provider.feedError(code, stderr)
    var retry = Provider.quotaRetryAt(stderr, Date.now())
    if (retry > 0) {
      retryAfterMs = Math.max(retryAfterMs, retry)
      lastError = error
    }
    return error
  }

  function openMatch(matchId) {
    Quickshell.execDetached(["xdg-open", "https://sportapi.ai/football-api/"])
  }

  Process {
    id: matchesProcess
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: root._matchesOutput = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: root._matchesErr = text }
    onExited: function(code) {
      if (code !== 0) {
        var error = root.feedError(code, root._matchesErr)
        if (root.requestDateKey === root.dateKey) root.lastError = error
        root.finishMatches()
        return
      }
      root.applyMatches(root._matchesOutput)
    }
  }

  Process {
    id: catalogProcess
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: root._catalogOutput = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: root._catalogErr = text }
    onExited: function(code) {
      if (code !== 0) { root.feedError(code, root._catalogErr); return }
      var parsed = Provider.parseCatalog(root._catalogOutput)
      if (parsed.ok && parsed.leagues.length) { root.featuredLeagues = parsed.leagues; root.catalogLoaded = true }
    }
  }

  Process {
    id: detailsProcess
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: root._detailOutput = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: root._detailErr = text }
    onExited: function(code) {
      root.detailLoading = false
      var error = code !== 0 ? root.feedError(code, root._detailErr) : ""
      if (root.detailWantedId !== root.detailRequestId) { Qt.callLater(function(){root.loadMatch(root.detailWantedId)}); return }
      if (error) { root.detailError = error; return }
      root.applyDetails(root._detailOutput)
    }
  }

  Process {
    id: statsProcess
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: root._statsOutput = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: root._statsErr = text }
    onExited: function(code) {
      if (code !== 0) { root.feedError(code, root._statsErr); return }
      if (!root.matchDetail || root.matchDetail.id !== root.statsRequestId) return
      var stats = Provider.parseStats(root._statsOutput, root.statsRequestId)
      if (stats.ok) { var next = Object.assign({}, root.matchDetail); next.stats = stats.stats; root.matchDetail = next }
    }
  }

  Process {
    id: tableProcess
    stdout: StdioCollector { waitForEnd: true; onStreamFinished: root._tableOutput = text }
    stderr: StdioCollector { waitForEnd: true; onStreamFinished: root._tableErr = text }
    onExited: function(code) {
      root.tableLoading = false
      var error = code !== 0 ? root.feedError(code, root._tableErr) : ""
      if (root.tableLeagueId !== root.tableRequestId) { Qt.callLater(function(){root.loadTable(root.tableLeagueId)}); return }
      if (error) { root.tableError = error; return }
      root.applyTable(root._tableOutput)
    }
  }

  Process {
    id: toastProcess
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._toastOutput = text
    }
    onExited: function() { Qt.callLater(root.sendNextToast) }
  }

  Timer {
    interval: root.pollMs
    running: root.active
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      if (root.dateKey === root.todayKey) root.refreshMatches()
    }
  }

  // Roll the selected day over at local midnight while the panel sits on Today.
  Timer {
    interval: 30000
    running: root.active
    repeat: true
    onTriggered: {
      root.clockNow = Date.now()
      var today = Model.dateKeyFromDate(new Date())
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
