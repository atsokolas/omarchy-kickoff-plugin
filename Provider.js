// SportAPI adapter. The provider's numeric IDs are a separate namespace from
// FotMob. Only documented API paths are requested, and no key enters QML.
var BASE = "https://sportapi.ai/api";
var MISSING_KEY = 78;
var CATALOG_URL = BASE + "/standings/leagues";
var FEATURED = [
    {
        id: "sp:24",
        name: "Premier League"
    },
    {
        id: "sp:1",
        name: "Spanish La Liga"
    }
];
function scoped(id) {
    return /^\d{1,12}$/.test(String(id)) ? "sp:" + id : "";
}
function numeric(id) {
    return /^sp:\d{1,12}$/.test(String(id)) ? String(id).slice(3) : "";
}
function pair(n) {
    return n < 10 ? "0" + n : String(n);
}
function localKey(d) {
    return String(d.getFullYear()) + pair(d.getMonth() + 1) + pair(d.getDate());
}
function utcDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
}
function matchesUrls(key) {
    if (!/^\d{8}$/.test(String(key)))
        return [];
    var day = new Date(Number(key.slice(0, 4)), Number(key.slice(4, 6)) - 1, Number(key.slice(6, 8)));
    if (localKey(day) !== key)
        return [];
    var next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    // Provider calendar is CET/CEST. Bound the possible offsets; filter results
    // using actual UTC kickoffs rather than guessing the DST transition.
    var start = utcDay(day.getTime() + 3600000), end = utcDay(next.getTime() - 1 + 7200000);
    var urls = [], ms = Date.parse(start + "T00:00:00Z"), last = Date.parse(end + "T00:00:00Z");
    for (; ms <= last; ms += 86400000)
        urls.push(BASE + "/fixtures/date/" + utcDay(ms));
    return urls;
}
function detailUrls(id) {
    var n = numeric(id);
    return n ? [BASE + "/fixtures/" + n, BASE + "/fixtures/" + n + "/stats"] : [];
}
function tableUrls(id) {
    var n = numeric(id);
    return n ? [BASE + "/standings/" + n] : [];
}
// Read a local 0600 file. Header passes over stdin, not command arguments,
// and redirects are not followed. All bodies together remain within the cap.
var FETCH_SCRIPT = 'set -o pipefail; keyfile="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/kickoff/sportapi.key"; ' + 'key=""; [ -r "$keyfile" ] && { IFS= read -r key < "$keyfile" || :; }; ' + '[[ "$key" =~ ^[A-Za-z0-9_-]{12,160}$ ]] || exit 78; ' + 'timeout="$1"; cap="$2"; shift 2; printf "["; sep=""; ' + 'for url in "$@"; do printf "%s" "$sep"; ' + 'printf "X-Api-Key: %s\\n" "$key" | curl -fsS --max-time "$timeout" --max-filesize "$cap" --header @- -H "Accept: application/json" --write-out "%{stderr}kickoff-http|%{http_code}|%header{retry-after}|%header{x-ratelimit-remaining}|%header{x-ratelimit-reset}|%header{x-ratelimit-month-remaining}|%header{x-ratelimit-month-reset}\\n" -- "$url" | head -c "$((cap+1))" || exit $?; ' + 'sep=","; done; printf "]"';
function command(urls, timeout, cap) {
    if (!urls.length || urls.some(function (u) {
        return !/^https:\/\/sportapi\.ai\/api\/(?:fixtures\/(?:date\/\d{4}-\d{2}-\d{2}|\d{1,12}(?:\/stats)?)|standings\/(?:leagues|\d{1,12}))$/.test(u);
    }))
        return [];
    return ["bash", "-c", FETCH_SCRIPT, "kickoff-sportapi", String(timeout), String(Math.floor((cap - urls.length - 2) / urls.length))].concat(urls);
}
function fail(label) {
    return {
        ok: false,
        error: label || "Unexpected SportAPI response"
    };
}
function envelopes(raw, cap) {
    if (String(raw || "").length > cap)
        return null;
    try {
        var a = JSON.parse(raw);
        return Array.isArray(a) && a.length && a.every(function (x) {
            return x && x.success === true;
        }) ? a : null;
    } catch (e) {
        return null;
    }
}
function normalize(f) {
    if (!f || !scoped(f.id) || !scoped(f.league_id) || !scoped(f.home_id) || !scoped(f.away_id) || !f.home_team || !f.away_team || !f.league_name || !f.kickoff_utc || !isFinite(Date.parse(f.kickoff_utc)))
        return null;
    var status = String(f.status || ""), state;
    if (status === "LIVE" || status === "HT")
        state = "live";
    else if (["FT", "AET", "PENS"].indexOf(status) >= 0)
        state = "finished";
    else if (["Postponed", "Cancelled", "Suspended"].indexOf(status) >= 0)
        state = "cancelled";
    else if (status === "Scheduled")
        state = "upcoming";
    else
        return null;
    var home = {
        id: scoped(f.home_id),
        name: String(f.home_team),
        longName: String(f.home_team),
        score: typeof f.home_score === "number" ? f.home_score : null
    };
    var away = {
        id: scoped(f.away_id),
        name: String(f.away_team),
        longName: String(f.away_team),
        score: typeof f.away_score === "number" ? f.away_score : null
    };
    var clock = f.minute === null || f.minute === undefined ? "" : String(f.minute);
    if (/^\d+(?:\+\d+)?$/.test(clock))
        clock += "'";
    return {
        id: scoped(f.id),
        leagueId: scoped(f.league_id),
        primaryLeagueId: scoped(f.league_id),
        leagueName: String(f.league_name),
        country: String(f.league_geo || ""),
        timeTS: Date.parse(f.kickoff_utc),
        utcTime: String(f.kickoff_utc),
        home: home,
        away: away,
        state: state,
        started: state === "live" || state === "finished",
        finished: state === "finished",
        cancelled: state === "cancelled",
        ongoing: state === "live",
        scoreStr: home.score !== null && away.score !== null ? home.score + " - " + away.score : "",
        liveTimeShort: state === "live" ? clock : "",
        statusReason: state === "finished" ? status : state === "cancelled" ? status : ""
    };
}
function parseMatches(raw, key) {
    var values = envelopes(raw, 8 * 1024 * 1024), urls = matchesUrls(key);
    if (!values || values.length !== urls.length)
        return fail();
    var leagues = [], map = {}, seen = {};
    for (var i = 0; i < values.length; i++) {
        if (values[i].date !== urls[i].slice(-10) || !Array.isArray(values[i].data))
            return fail("Unexpected calendar date in SportAPI response");
        for (var j = 0; j < values[i].data.length; j++) {
            var m = normalize(values[i].data[j]);
            if (!m)
                return fail("Invalid match in SportAPI response");
            if (localKey(new Date(m.timeTS)) !== key || seen[m.id])
                continue;
            seen[m.id] = true;
            var lg = map[m.leagueId];
            if (!lg) {
                lg = {
                    id: m.leagueId,
                    primaryId: m.leagueId,
                    name: m.leagueName,
                    country: m.country,
                    matches: []
                };
                map[m.leagueId] = lg;
                leagues.push(lg);
            }
            lg.matches.push(m);
        }
    }
    return {
        ok: true,
        error: "",
        date: key,
        leagues: leagues
    };
}
function parseDetails(raw, id) {
    var a = envelopes(raw, 4 * 1024 * 1024);
    if (!a || !a[0].fixture)
        return fail();
    var f = a[0].fixture, m = normalize(f);
    if (!m || m.id !== id)
        return fail("Unexpected match identity");
    m.home.imageUrl = "";
    m.away.imageUrl = "";
    m.clock = m.state === "live" ? (m.liveTimeShort || "LIVE") : m.state === "finished" ? m.statusReason : m.state === "cancelled" ? m.statusReason : "";
    m.events = [];
    m.stats = [];
    var events = Array.isArray(f.events) ? f.events : [];
    for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (!e)
            continue;
        var kind = e.event_type;
        if (["goal", "yellow_card", "red_card"].indexOf(kind) < 0)
            continue;
        var card = kind === "yellow_card" ? "Yellow" : kind === "red_card" ? "Red" : "";
        m.events.push({
            type: card ? "Card" : "Goal",
            clock: String(e.minute || ""),
            isHome: e.team_side === "home",
            label: (card ? card + " · " : "") + String(e.player_name || ""),
            card: card
        });
    }
    if (a[1]) {
        var stats = normalizeStats(a[1], id);
        if (stats.ok)
            m.stats = stats.stats;
    }
    return {
        ok: true,
        error: "",
        match: m
    };
}
function normalizeStats(r, id) {
    if (!r || scoped(r.fixture_id) !== id)
        return fail("Unexpected statistics identity");
    var out = [];
    if (r.available === true && r.data && r.data.home && r.data.away) {
        var fields = [['shots', 'Shots'], ['shots_on_target', 'Shots on target'], ['fouls', 'Fouls'], ['total_passes', 'Passes'], ['pass_accuracy', 'Pass accuracy'], ['tackles', 'Tackles'], ['saves', 'Saves'], ['yellow_cards', 'Yellow cards']];
        for (var i = 0; i < fields.length; i++) {
            var k = fields[i][0], h = r.data.home[k], w = r.data.away[k];
            if (h !== undefined && h !== null && w !== undefined && w !== null)
                out.push({
                    title: fields[i][1],
                    home: h,
                    away: w
                });
        }
    }
    return {
        ok: true,
        stats: out
    };
}
function parseStats(raw, id) {
    var a = envelopes(raw, 4 * 1024 * 1024);
    return a ? normalizeStats(a[0], id) : fail();
}
function parseTable(raw, id) {
    var a = envelopes(raw, 12 * 1024 * 1024);
    if (!a || !a[0].league || scoped(a[0].league.id) !== id || !Array.isArray(a[0].data))
        return fail("Unexpected table identity");
    var data = a[0], rows = [];
    for (var i = 0; i < data.data.length; i++) {
        var r = data.data[i];
        if (!r || !r.team || !scoped(r.team.id) || !r.team.name)
            return fail();
        rows.push({
            pos: r.position,
            id: scoped(r.team.id),
            name: String(r.team.short_name || r.team.name),
            longName: String(r.team.name),
            played: r.played,
            wins: r.won,
            draws: r.draw,
            losses: r.lost,
            gd: r.goal_difference,
            pts: r.points,
            goals: String(r.goals_for) + "-" + String(r.goals_against),
            qualColor: ""
        });
    }
    return {
        ok: true,
        error: "",
        name: String(data.league.name || ""),
        rows: rows
    };
}
function isFeatured(name, geo) {
    var n = String(name).toLowerCase(), g = String(geo || "");
    return (g === "GB-ENG" && n === "premier league") || (g === "ES" && /^(spanish )?la ?liga$/.test(n)) || (g === "DE" && /^(german )?bundesliga$/.test(n)) || (g === "IT" && /^(italian )?serie a$/.test(n)) || (g === "FR" && /^(french )?ligue 1$/.test(n)) || /^(uefa )?(champions league|europa league)$/.test(n) || /^(major league soccer|mls)$/.test(n);
}
function parseCatalog(raw) {
    var a = envelopes(raw, 1024 * 1024);
    if (!a || !Array.isArray(a[0].data))
        return fail();
    var out = [];
    for (var i = 0; i < a[0].data.length; i++) {
        var r = a[0].data[i];
        if (r && scoped(r.id) && r.name && isFeatured(r.name, r.geo))
            out.push({
                id: scoped(r.id),
                name: String(r.name)
            });
    }
    return {
        ok: true,
        leagues: out
    };
}
function addTeams(old, leagues) {
    var index = {}, out = [];
    function add(t) {
        if (!t || !numeric(t.id) || !t.name || index[t.id])
            return;
        index[t.id] = true;
        out.push(t);
    }
    for (var i = 0; i < old.length; i++)
        add(old[i]);
    for (var j = 0; j < leagues.length; j++) {
        var lg = leagues[j];
        for (var k = 0; k < lg.matches.length; k++) {
            var m = lg.matches[k];
            [m.home, m.away].forEach(function (t) {
                add({
                    id: t.id,
                    name: t.name,
                    leagueId: lg.id,
                    leagueName: lg.name
                });
            });
        }
    }
    return out;
}
function resolveFollowed(teams, catalog) {
    return teams.map(function (t) {
        if (numeric(t.id))
            return t;
        var hits = catalog.filter(function (c) {
            return String(c.name).trim().toLowerCase() === String(t.name).trim().toLowerCase();
        });
        return hits.length === 1 ? hits[0] : t;
    });
}
function search(teams, query) {
    var q = String(query || "").trim().toLowerCase();
    return q.length < 2 ? [] : teams.filter(function (t) {
        return String(t.name).toLowerCase().indexOf(q) >= 0;
    }).slice(0, 30);
}
// The provider documents Retry-After in seconds and separate UTC resets.
// A 429 without usable metadata must not assume that tomorrow restores
// the monthly budget. Missing metadata is deliberately conservative.
function hasHttpStatus(stderr, code) {
    return new RegExp("^(?:kickoff-http\\|" + code + "\\||" + code + "$|curl: \\(22\\) The requested URL returned error: " + code + "$)", "m").test(String(stderr || ""));
}
function quotaRetryAt(stderr, now) {
    var lines = String(stderr || "").split("\n");
    var retry = 0, saw429 = false;
    var date = new Date(now);
    var tomorrow = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
    var nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    function reset(value, relative) {
        if (!/^\d+$/.test(value || ""))
            return 0;
        var time = Number(value) * 1000 + (relative ? now : 0);
        return time > now && time <= now + 32 * 86400000 ? time : 0;
    }
    for (var i = 0; i < lines.length; i++) {
        var fields = lines[i].trim().split("|");
        if (fields[0] !== "kickoff-http" || fields[1] !== "429")
            continue;
        saw429 = true;
        var wait = reset(fields[2], true);
        var day = fields[3] === "0" ? (reset(fields[4], false) || tomorrow) : 0;
        var month = fields[5] === "0" ? (reset(fields[6], false) || nextMonth) : 0;
        retry = Math.max(retry, wait, day, month);
    }
    return retry || (saw429 || hasHttpStatus(stderr, 429) ? nextMonth : 0);
}
function feedError(code, stderr) {
    if (code === MISSING_KEY)
        return "Set up a free SportAPI key (see README)";
    if (code === 63)
        return "The score feed sent too much";
    if (hasHttpStatus(stderr, 429))
        return "SportAPI quota exhausted; retry after reset";
    if ((hasHttpStatus(stderr, 401) || hasHttpStatus(stderr, 403)))
        return "SportAPI denied access; check your key";
    return "Could not reach SportAPI";
}
if (typeof module !== "undefined")
    module.exports = {
        BASE: BASE,
        CATALOG_URL: CATALOG_URL,
        FEATURED: FEATURED,
        MISSING_KEY: MISSING_KEY,
        scoped: scoped,
        numeric: numeric,
        matchesUrls: matchesUrls,
        detailUrls: detailUrls,
        tableUrls: tableUrls,
        command: command,
        parseMatches: parseMatches,
        parseDetails: parseDetails,
        parseStats: parseStats,
        parseTable: parseTable,
        parseCatalog: parseCatalog,
        isFeatured: isFeatured,
        addTeams: addTeams,
        resolveFollowed: resolveFollowed,
        search: search,
        feedError: feedError,
        quotaRetryAt: quotaRetryAt
    };
