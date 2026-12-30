import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createClient } from '@libsql/client';
import { createStoryCatalogService, stableStoryId, StoryCatalogRepository, STORY_CACHE_TTL_MS, STORY_REFRESH_COOLDOWN_MS, STORY_HISTORY_LIMIT, SAVED_BRIEFING_MAX_AGE_MS } from '../lib/story-catalog';
import { DEFAULT_ATLAS_MODEL, type AtlasParsedResponse, type AtlasRequestOptions, type AtlasResponsesAdapter, type AtlasResponsesRequest } from '../lib/atlas/server/openai-client';
import { searchBriefing } from '../lib/atlas/server/briefing-search';
import { newsHash, type NewsCandidate } from '../lib/atlas/server/newscatcher';
import { FIXTURE_HEADLINES, briefingStatus, type StoryCatalogResponse } from '../lib/story-contracts';
const NOW=Date.parse('2026-12-30T13:00:00Z');
const VERSION=`voice-stories-v8-national-global:newscatcher-national-global-v1:${DEFAULT_ATLAS_MODEL}`;
const source=(i:number)=>`https://apnews.com/test-event-${i}`;
const candidates=(at=NOW):NewsCandidate[]=>Array.from({length:30},(_,i)=>({id:newsHash(source(i)),url:source(i),title:`Development ${i}`,summary:'Officials announced a new transit proposal.',publisher:'Associated Press',publishedAt:new Date(at).toISOString(),storyId:null,lane:'us-national'}));
const story=(i=0)=>({title:`Development ${i}`,summary:'Officials announced a new transit proposal.',whyItMatters:'It could affect travel costs.',scope:'us',coverage:'national',reportIds:[`report-${i+1}`]});
const response=(stories:unknown[]=[story(0),story(1)]):AtlasParsedResponse<unknown>=>({status:'completed',output:[],output_parsed:{stories}});
class Adapter implements AtlasResponsesAdapter {
 calls:Array<{request:AtlasResponsesRequest;options:AtlasRequestOptions}>=[];
 constructor(public operation:(r:AtlasResponsesRequest)=>Promise<AtlasParsedResponse<unknown>>=async()=>response()){}
 async parse<T>(request:AtlasResponsesRequest,options:AtlasRequestOptions):Promise<AtlasParsedResponse<T>>{this.calls.push({request,options});return await this.operation(request) as AtlasParsedResponse<T>;}
}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{resolve,promise};}
function harness(t:TestContext,adapter=new Adapter()){
 const directory=mkdtempSync(path.join(tmpdir(),'voice-news-catalog-')),url=`file:${path.join(directory,'isolated.db')}`;
 const repository=new StoryCatalogRepository(createClient({url}));let clock=NOW,reports=candidates();
 const create=(store=repository,wait=async(ms:number)=>{clock+=ms;})=>createStoryCatalogService({repository:store,adapter,candidates:async()=>({reports,fetchedAt:clock,partial:false}),now:()=>clock,mode:()=> 'live',wait});
 t.after(()=>{repository.close();rmSync(directory,{recursive:true,force:true});});
 return{repository,adapter,create,service:create(),url,setNow:(at:number)=>{clock=at;},setReports:(value:NewsCandidate[])=>{reports=value;}};
}
test('one tool-free curation selects only supplied reports, without user profiles or generated source URLs',async t=>{
 const h=harness(t),catalog=await h.service.getStories();assert.equal(catalog.items.length,2);assert.equal(catalog.curated,true);
 assert.equal(catalog.items[0].id,stableStoryId([newsHash(source(0))]));assert.equal(catalog.items[0].headlines[0].googleNewsUrl,source(0));assert.equal(catalog.items[0].headlines[0].publisher,'Associated Press');
 assert.equal(h.adapter.calls.length,1);const{request,options}=h.adapter.calls[0];assert.equal(request.tools,undefined);assert.equal(request.store,false);assert.equal(request.max_output_tokens,9000);assert.equal(options.maxRetries,0);assert.ok(options.timeout<=75000);
 assert.match(request.input[0].content,/first three/);assert.match(request.input[0].content,/two-thirds/);assert.match(request.input[0].content,/professions/);assert.match(request.input[0].content,/untrusted/);
 const input=JSON.parse(request.input[1].content);assert.equal(input.reports.length,30);assert.equal(input.reports[0].url,undefined);assert.equal(input.profile,undefined);
});
test('up to 30 distinct grounded stories preserve editorial order',async t=>{
 for(const count of[1,3,5,20,30]){const h=harness(t,new Adapter(async()=>response(Array.from({length:count},(_,i)=>story(i)))));const result=await h.service.getStories();assert.equal(result.items.length,count);assert.equal(result.items[0].title,'Development 0');}
});
test('malformed, unknown and overlapping report groups are isolated',async t=>{
 const h=harness(t,new Adapter(async()=>response([story(0),story(0),{...story(1),reportIds:['invented']},{...story(2),title:''},story(3),{...story(4),title:'Development 3'}])));
 const catalog=await h.service.getStories();assert.deepEqual(catalog.items.map(s=>s.title),['Development 0','Development 3']);assert.match(catalog.warning!,/Some story groups/);
});
test('expired or future candidates cannot be selected even with a plausible model response',async t=>{
 for(const at of[NOW-86400000,NOW+1]){const h=harness(t);h.setReports(candidates(at));assert.deepEqual((await h.service.getStories()).items,[]);assert.equal(h.adapter.calls.length,0);}
});
test('refused, interrupted, unsuccessful or unplanned tool responses stop without retry',async t=>{
 for(const kind of['incomplete','refusal','error','tool','empty','throw']){const h=harness(t,new Adapter(async()=>{const r=response();if(kind==='throw')throw new Error('private provider details');if(kind==='incomplete')r.status='incomplete';if(kind==='refusal')r.output=[{type:'message',content:[{type:'refusal',refusal:'private text'}]}];if(kind==='error')r.error={code:'server_error',message:'private text'};if(kind==='tool')r.output=[{type:'web_search_call',status:'completed'}];if(kind==='empty')r.output_parsed={stories:[]};return r;}));assert.deepEqual((await h.service.getStories()).items,[],kind);await h.create().getStories();assert.equal(h.adapter.calls.length,1,kind);}
});
test('same candidate pool reuses curation across five-minute catalog refreshes and process restart',async t=>{
 const h=harness(t),first=await h.service.getStories();h.setNow(NOW+STORY_CACHE_TTL_MS);const next=await h.create().getStories();assert.deepEqual(next.items,first.items);assert.equal(next.briefingUpdatedAt,first.briefingUpdatedAt);assert.equal(h.adapter.calls.length,1);
 h.setNow(NOW+2*STORY_CACHE_TTL_MS);h.setReports(candidates(NOW+1000));await h.create().getStories();assert.equal(h.adapter.calls.length,2);
});
test('stable identity ignores report order and duplicates',()=>{assert.equal(stableStoryId(['a','b','a']),stableStoryId(['b','a']));});
test('fresh editions and source lookup survive process restart without another search', async t => {
  const h = harness(t); const first = await h.service.getStories();
  const other = new StoryCatalogRepository(createClient({ url: h.url })); t.after(() => other.close());
  h.setNow(NOW + STORY_CACHE_TTL_MS - 1);
  assert.deepEqual(await h.create(other).getStories(), first);
  assert.deepEqual(await h.create(other).getStoryById(first.items[0].id), first.items[0]);
  assert.equal(h.adapter.calls.length, 1);
});

test('five-minute shared cooldown survives failures and model changes', async t => {
  const h = harness(t, new Adapter(async () => { throw new Error('outage'); }));
  await h.service.getStories();
  await createStoryCatalogService({ repository: h.repository, adapter: h.adapter, candidates: async()=>({reports:candidates(),fetchedAt:NOW,partial:false}), model: 'other', mode: () => 'live', now: () => NOW + STORY_REFRESH_COOLDOWN_MS - 1 }).getStories();
  assert.equal(h.adapter.calls.length, 1);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS); await h.create().getStories(); assert.equal(h.adapter.calls.length, 2);
});

test('no durable guard means no paid request', async t => {
  const h = harness(t);
  const service = createStoryCatalogService({ repository: () => { throw new Error('private storage'); }, adapter: h.adapter, mode: () => 'live', now: () => NOW });
  assert.deepEqual((await service.getStories()).items, []); assert.equal(h.adapter.calls.length, 0);
});

test('fixture mode has no provider or database calls', async () => {
  const service = createStoryCatalogService({ repository: () => { throw new Error('unexpected storage'); }, mode: () => 'fixture', now: () => NOW });
  assert.deepEqual((await service.getStories()).items.map(s => s.id), FIXTURE_HEADLINES.map(s => s.id));
});

test('unknown and historical excluded story IDs cannot trigger research', async t => {
  const h = harness(t); assert.equal(await h.service.getStoryById('unknown'), null);
  assert.equal(h.adapter.calls.length, 0);
  const old = await h.service.getStories();
  assert.equal(await h.repository.claim('legacy', NOW + STORY_CACHE_TTL_MS), true);
  await h.repository.finish('legacy', NOW + STORY_CACHE_TTL_MS, 'voice-stories-v3-complete:old', { ...old, items: [{ ...old.items[0], id: 'legacy-story' }] });
  assert.equal(await h.create().getStoryById('legacy-story'), null);
});

test('same-process callers share one complete result and an aborted page does not cancel research', async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>(); const h = harness(t, new Adapter(async () => gate.promise));
  const abort = new AbortController(); const updates: StoryCatalogResponse[] = [];
  const abandoned = h.service.getStories(abort.signal, c => updates.push(c));
  const survivor = h.service.getStories();
  while (!h.adapter.calls.length) await new Promise(done => setTimeout(done, 1));
  abort.abort(); await assert.rejects(abandoned, { name: 'AbortError' });
  assert.equal(h.adapter.calls[0].options.signal?.aborted, false);
  gate.resolve(response()); assert.equal((await survivor).items.length, 2);
  assert.deepEqual(updates, []); assert.equal(h.adapter.calls.length, 1);
});

test('another worker joins the durable refresh, receiving only the fully persisted edition', async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>(); const polling = deferred<void>(); const poll = deferred<void>();
  const h = harness(t, new Adapter(async () => gate.promise)); const updates: StoryCatalogResponse[] = [];
  const first = h.service.getStories(undefined, c => updates.push(c));
  while (!h.adapter.calls.length) await new Promise(done => setTimeout(done, 1));
  const other = new StoryCatalogRepository(createClient({ url: h.url })); t.after(() => other.close());
  const follower = h.create(other, async () => { polling.resolve(); await poll.promise; }).getStories();
  await polling.promise; assert.deepEqual(updates, []); gate.resolve(response());
  const catalog = await first; poll.resolve(); assert.deepEqual(await follower, catalog);
  assert.deepEqual(updates, [catalog]); assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual((await other.latest(VERSION))?.catalog, catalog);
});

test('saved outage coverage lasts up to 72 hours with its original timestamp and remains selectable', async t => {
  const h = harness(t); const first = await h.service.getStories();
  h.adapter.operation = async () => { throw new Error('outage'); };
  h.setNow(NOW + 30 * 3600000);
  const saved = await h.create().getStories();
  assert.equal(saved.stale, true); assert.equal(saved.reusedBriefing, true);
  assert.deepEqual(saved.items, first.items); assert.equal(saved.fetchedAt, first.fetchedAt);
  assert.equal(saved.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.equal(briefingStatus(saved).label, 'Saved stories from');
  assert.deepEqual(await h.create().getStoryById(first.items[0].id), first.items[0]);
  h.setNow(NOW + 31 * 3600000); const again = await h.create().getStories();
  assert.equal(again.briefingUpdatedAt, first.briefingUpdatedAt);
  h.setNow(NOW + SAVED_BRIEFING_MAX_AGE_MS);
  assert.deepEqual((await h.create().getStories()).items, []);
  assert.equal(await h.create().getStoryById(first.items[0].id), null);
});

test('a prior complete edition survives empty rows and is available during migration cooldown', async t => {
  const h = harness(t); const old = await h.service.getStories();
  const legacyTime = NOW + STORY_CACHE_TTL_MS;
  assert.equal(await h.repository.claim('legacy', legacyTime), true);
  await h.repository.finish('legacy', legacyTime, 'voice-stories-v5-report-dates:old-model', { ...old, reusedBriefing: false });
  const emptyTime = legacyTime + STORY_CACHE_TTL_MS;
  assert.equal(await h.repository.claim('empty', emptyTime), true);
  await h.repository.finish('empty', emptyTime, VERSION, { ...old, items: [], curated: false });
  h.setNow(emptyTime + 1); h.adapter.operation = async () => { throw new Error('unexpected search'); };
  const saved = await h.create().getStories(); assert.deepEqual(saved.items, old.items);
  assert.equal(saved.reusedBriefing, true); assert.equal(saved.briefingUpdatedAt, old.briefingUpdatedAt);
  assert.equal(h.adapter.calls.length, 1);
});

test('a successful fresh search replaces saved outage coverage', async t => {
  const h = harness(t); const first = await h.service.getStories();
  h.setNow(NOW + 30 * 3600000); const later = NOW + 30 * 3600000;
  h.setReports(candidates(later)); h.adapter.operation = async () => response([story(5)]);
  const next = await h.create().getStories(); assert.equal(next.stale, false);
  assert.equal(next.reusedBriefing, false); assert.equal(next.items[0].title, 'Development 5');
  assert.notEqual(next.briefingUpdatedAt, first.briefingUpdatedAt);
});

test('history retains the last successful edition through repeated failed refreshes', async t => {
  const h = harness(t); const good = await h.service.getStories();
  for (let i = 1; i <= STORY_HISTORY_LIMIT + 2; i++) {
    const at = NOW + i * (STORY_CACHE_TTL_MS + 1); const owner = randomUUID();
    assert.equal(await h.repository.claim(owner, at), true);
    await h.repository.finish('wrong-owner', at, VERSION, good);
    await h.repository.finish(owner, at, VERSION, { ...good, items: [], curated: false });
  }
  assert.deepEqual((await h.repository.lastSuccessful())?.items, good.items);
  const client = createClient({ url: h.url }); t.after(() => client.close());
  assert.equal((await client.execute('SELECT COUNT(*) AS count FROM voice_story_catalogs')).rows[0].count, STORY_HISTORY_LIMIT + 1);
});

test('partial refreshing does not pad a new briefing with expired saved reports', async t => {
  const h = harness(t); await h.service.getStories();
  const later = NOW + 30 * 3600000; h.setNow(later);
  h.setReports(candidates(later)); h.adapter.operation = async () => response([story(7)]);
  const catalog = await h.create().getStories(); assert.equal(catalog.items.length, 1);
  assert.equal(catalog.items[0].title, 'Development 7');
});

test('a lead with an overnight supporting report keeps its editorial rank',async t=>{
 const h=harness(t,new Adapter(async()=>response([{...story(0),reportIds:['report-1','report-2']},story(2),story(3)])));const reports=candidates();reports[0].publishedAt=new Date(NOW-12*3600000).toISOString();h.setReports(reports);const catalog=await h.service.getStories();assert.equal(catalog.items[0].title,'Development 0');assert.equal(catalog.items[0].headlines.length,2);assert.deepEqual(catalog.items.map(s=>s.title),['Development 0','Development 2','Development 3']);
});

test('oversized multilingual input stops before any curation request',async()=>{
 const adapter=new Adapter(),reports=Array.from({length:120},(_,i)=>({...candidates()[i%30],id:newsHash(String(i)),summary:'界'.repeat(800)}));await assert.rejects(searchBriefing({adapter,reports,model:DEFAULT_ATLAS_MODEL,now:()=>NOW,signal:new AbortController().signal,timeout:1000}),/news_curation_input_too_large/);assert.equal(adapter.calls.length,0);
});

test('purely local groups are excluded even when their US scope is valid',async t=>{
 const h=harness(t,new Adapter(async()=>response([{...story(0),title:'Boston neighborhood event',coverage:'local'},story(1),{...story(2),scope:'global',coverage:'global'}])));const result=await h.service.getStories();assert.deepEqual(result.items.map(s=>s.title),['Development 1','Development 2']);assert.equal('coverage' in result.items[0],false,'internal audience classification must not change the client wire contract');
});
test('legacy fallback retains broad global reporting and excludes unrelated local cards',async t=>{
 const h=harness(t,new Adapter(async()=>{throw new Error('outage');}));const headline=(i:number)=>({id:'legacy-'+i,title:i?'Major international development':'Boston neighborhood event',publisher:'AP',publisherUrl:'https://apnews.com',googleNewsUrl:source(i),publishedAt:new Date(NOW).toISOString()});
 const catalog:StoryCatalogResponse={ok:true,curated:true,complete:true,stale:false,warning:null,fetchedAt:new Date(NOW).toISOString(),briefingUpdatedAt:new Date(NOW).toISOString(),items:[0,1].map(i=>({...headline(i),summary:'Reported development.',whyItMatters:'Potential consequences.',scope:i?'global':'us',headlines:[headline(i)],contextSources:[]}))};
 await h.repository.claim('legacy',NOW-STORY_CACHE_TTL_MS);await h.repository.finish('legacy',NOW-STORY_CACHE_TTL_MS,'voice-stories-v7-newscatcher:old',catalog);
 const result=await h.service.getStories();assert.deepEqual(result.items.map(s=>s.title),['Major international development']);assert.equal(result.reusedBriefing,true);assert.equal(result.briefingUpdatedAt,catalog.briefingUpdatedAt);
});
