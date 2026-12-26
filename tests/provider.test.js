const test = require('node:test')
const assert = require('node:assert/strict')
const P = require('../Provider.js')
const fixture = {id:13596176,home_id:311,away_id:352,kickoff_utc:'2026-12-26T18:30:00Z',home_score:2,away_score:1,status:'LIVE',minute:"67'",league_id:24,league_name:'Premier League',league_geo:'GB-ENG',home_team:'Arsenal',away_team:'Leeds United'}
const date = '20261226'
const response = items => ({success:true,data:items})
function dayPayload(...items){return JSON.stringify(P.matchesUrls(date).map((url,i)=>({...response(items[i]||[]),date:url.slice(-10)})))}
test('SportAPI envelopes normalize to scoped ids and local date, deduplicate, preserve zero scores', () => {
  const p = P.parseMatches(dayPayload([fixture, {...fixture,id:9,kickoff_utc:'2026-12-28T00:00:00Z'}],[fixture]),date)
  assert.equal(p.ok,true)
  assert.equal(p.leagues.length,1)
  assert.equal(p.leagues[0].id,'sp:24')
  assert.equal(p.leagues[0].matches.length,1)
  assert.equal(p.leagues[0].matches[0].home.id,'sp:311')
  assert.equal(p.leagues[0].matches[0].state,'live')
  assert.equal(p.leagues[0].matches[0].liveTimeShort,"67'")
  assert.equal(P.parseMatches(dayPayload([{...fixture,home_score:0}]),date).leagues[0].matches[0].home.score,0)
})
test('provider failure or wrong schema cannot be interpreted as no fixtures', () => {
  for (const raw of ['{}','[{"success":false,"data":[]}]','[{"success":true}]','[{"success":true,"data":[{}]}]']) assert.equal(P.parseMatches(raw,date).ok,false,raw)
  assert.equal(P.parseMatches(dayPayload([]),date).ok,true)
  assert.equal(P.parseMatches(JSON.stringify([{success:true,data:[],date:"1999-01-01"}]),date).ok,false)
  assert.equal(P.parseMatches(JSON.stringify(JSON.parse(dayPayload([])).slice(0,-1)),date).ok,false)
})
test('details, standings and stats preserve identity and absent data', () => {
  const p = P.parseDetails(JSON.stringify([{success:true,fixture:{...fixture,events:[{event_type:'goal',team_side:'home',player_name:'Player',minute:"67'"}]}},{success:true,fixture_id:13596176,available:true,data:{home:{shots:10},away:{shots:7}}}]),'sp:13596176')
  assert.equal(p.ok,true); assert.equal(p.match.events[0].type,'Goal'); assert.deepEqual(p.match.stats[0],{title:'Shots',home:10,away:7})
  assert.equal(P.parseDetails(JSON.stringify([{success:true,fixture}]),'sp:1').ok,false)
  const table={success:true,league:{id:24,name:'Premier League'},data:[{position:1,team:{id:311,name:'Arsenal'},played:10,won:8,draw:1,lost:1,goals_for:14,goals_against:3,goal_difference:11,points:25}]}
  assert.equal(P.parseTable(JSON.stringify([table]),'sp:24').rows[0].pts,25)
  assert.equal(P.parseTable(JSON.stringify([table]),'sp:999').ok,false)
})
test('calendar query covers local day and safely rejects invalid ids',()=>{
  assert.ok(P.matchesUrls(date).length>=1); assert.ok(P.matchesUrls(date).every(u=>u.startsWith('https://sportapi.ai/api/fixtures/date/')))
  assert.equal(P.detailUrls('sp:123')[0],'https://sportapi.ai/api/fixtures/123')
  assert.deepEqual(P.detailUrls('123'),[])
  assert.deepEqual(P.detailUrls('sp:123/../../etc'),[])
})
test('legacy club names migrate only when uniquely identifiable; no numeric id collision',()=>{
  const teams=[{id:'sp:311',name:'Arsenal',leagueId:'sp:24'},{id:'sp:352',name:'Leeds United',leagueId:'sp:24'}]
  assert.equal(P.resolveFollowed([{id:'9825',name:'Arsenal'}],teams)[0].id,'sp:311')
  assert.equal(P.resolveFollowed([{id:'311',name:'Unknown'}],teams)[0].id,'311')
  assert.equal(P.resolveFollowed([{id:'9825',name:'Arsenal'}],teams.concat([{id:'sp:999',name:'Arsenal'}]))[0].id,'9825')
})

test('fetch refuses arbitrary hosts and reports credential and quota errors', () => {
  for (const url of ['https://evil.example','https://sportapi.ai.evil.test/api/fixtures/123','https://sportapi.ai/api/fixtures/123?key=bad']) assert.deepEqual(P.command([url],5,2000),[])
  assert.match(P.feedError(78,''), /key/i)
  assert.match(P.feedError(22,'curl: (22) The requested URL returned error: 429\n429'), /quota/i)
  assert.match(P.feedError(22,'401'), /key/i)
})

test('transport reads a local key via stdin, never from arguments, and refuses truncated data', () => {
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kickoff-provider-test-'))
  try {
    const keydir=path.join(dir,'omarchy','kickoff');fs.mkdirSync(keydir,{recursive:true})
    const cmd=P.command([P.CATALOG_URL],5,300)
    const env={...process.env,XDG_CONFIG_HOME:dir,PATH:dir+path.delimiter+process.env.PATH}
    let r=cp.spawnSync(cmd[0],cmd.slice(1),{env,encoding:'utf8'})
    assert.equal(r.status,78)
    fs.writeFileSync(path.join(keydir,'sportapi.key'),'sk_live_SYNTHETIC_TEST_ONLY\n',{mode:0o600})
    // Curl stand-in demands exactly the secret on stdin; no real network or key.
    fs.writeFileSync(path.join(dir,'curl'),`#!/bin/bash\nIFS= read -r header\n[[ "$header" == "X-Api-Key: sk_live_SYNTHETIC_TEST_ONLY" ]] || exit 98\n[[ "$*" != *SYNTHETIC* ]] || exit 99\nprintf '{"success":true,"data":[]}'\n`,{mode:0o700})
    r=cp.spawnSync(cmd[0],cmd.slice(1),{env,encoding:'utf8'});assert.equal(r.status,0);assert.deepEqual(JSON.parse(r.stdout),[{success:true,data:[]}]);assert.ok(!r.stdout.includes('SYNTHETIC'))
    fs.writeFileSync(path.join(dir,'curl'),'#!/bin/bash\ncat >/dev/null\necho 429 >&2\nexit 22\n',{mode:0o700})
    r=cp.spawnSync(cmd[0],cmd.slice(1),{env,encoding:'utf8'});assert.equal(r.status,22);assert.match(r.stderr,/429/);assert.equal(P.parseMatches(r.stdout,date).ok,false)
    fs.writeFileSync(path.join(dir,'curl'),`#!/bin/bash\ncat >/dev/null\n[[ "$*" == *'%header{x-ratelimit-month-reset}'* ]] || exit 99\nprintf "kickoff-http|429||20||0|\\n" >&2\nexit 22\n`,{mode:0o700})
    r=cp.spawnSync(cmd[0],cmd.slice(1),{env,encoding:'utf8'});assert.equal(r.status,22);assert.equal(P.quotaRetryAt(r.stderr, Date.parse('2026-12-26T12:00:00Z')),Date.parse('2027-01-01T00:00:00Z'))
    fs.writeFileSync(path.join(dir,'curl'),'#!/bin/bash\ncat >/dev/null\nyes x\n',{mode:0o700})
    r=cp.spawnSync(cmd[0],cmd.slice(1),{env,encoding:'utf8',timeout:5000,maxBuffer:1000});assert.notEqual(r.status,0);assert.ok(r.stdout.length<=300)
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})

test('quota cooldown follows daily and monthly reset headers independently', () => {
  const now = Date.parse('2026-12-26T12:00:00Z')
  const tomorrow = Date.parse('2026-12-27T00:00:00Z')
  const nextMonth = Date.parse('2027-01-01T00:00:00Z')
  const daily = 'kickoff-http|429|43200|0|' + tomorrow/1000 + '|120|' + nextMonth/1000
  const monthly = 'kickoff-http|429|475200|950|' + tomorrow/1000 + '|0|' + nextMonth/1000
  assert.equal(P.quotaRetryAt(daily, now), tomorrow)
  assert.equal(P.quotaRetryAt(monthly, now), nextMonth)
  assert.equal(P.quotaRetryAt(daily+'\n'+monthly, now), nextMonth)
  assert.equal(P.quotaRetryAt('kickoff-http|429||0|||', now), tomorrow)
  assert.equal(P.quotaRetryAt('kickoff-http|429||||0|', now), nextMonth)
  assert.equal(P.quotaRetryAt('kickoff-http|429|||||', now), nextMonth)
  assert.equal(P.quotaRetryAt('kickoff-http|200||429|0|403|0', now), 0)
  assert.match(P.feedError(18,'kickoff-http|200||429|0|403|0'), /reach/)
  assert.equal(P.quotaRetryAt('curl: timeout', now), 0)
  assert.equal(P.quotaRetryAt('kickoff-http|429|60||||', now), now+60000)
})
