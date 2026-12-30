import assert from 'node:assert/strict';
import test from 'node:test';
import {assertPilotBudget,inspectPilotResponse,pilotRequests,requestPilotLane} from '../scripts/newscatcher-pilot';
const NOW=Date.parse('2026-12-30T15:00:00Z');
const article=(extra={})=>({title:'New York transit proposal affects housing and jobs',url:'https://www.nytimes.com/2026/12/30/nyregion/transit.html',published_at:'2026-12-30T13:00:00Z',language:'en',source:{domain:'nytimes.com',name:'New York Times'},content_type:'news_report',summary:'City officials proposed a change.',...extra});
test('pilot is three bounded shared-news queries with true publication-date filters',()=>{
  const requests=pilotRequests();assert.equal(requests.length,3);
  for(const{body}of requests){assert.equal(body.limit,50);assert.equal(body.search_window,'24h');assert.equal(body.collapse,'story');assert.equal(body.effort,'medium');assert.equal(body.content_type,'news');assert.deepEqual(body.languages,['en']);assert.ok(Array.isArray(body.sources));}
  assert.match(requests[1].body.q,/New York/);assert.match(requests[2].body.q,/film/);
});
test('publication precision, safe URLs, source domains, language and duplicates are checked locally',()=>{
  const entries=[article(),article(),article({url:'https://nytimes.com.attacker.example/report'}),article({url:'https://user:secret@nytimes.com/report'}),article({published_at:'2026-12-30'}),article({published_at:'2026-12-29T13:00:00Z'}),article({published_at:'2026-12-31T13:00:00Z'}),article({language:'fr'}),article({content_type:'opinion'})];
  const result=inspectPilotResponse({results:entries},NOW,['nytimes.com']);assert.equal(result.articles.length,1);assert.equal(result.articles[0].publishedAt,'2026-12-30T13:00:00.000Z');assert.deepEqual(result.articles[0].cityMentions,['New York']);assert.equal(result.rejected.duplicate,1);assert.equal(result.rejected.date,2);
});
test('credential stays in the header and errors do not expose provider text or retry',async()=>{
  let calls=0;const fakeKey='synthetic-test-key';
  const fetcher:typeof fetch=async(input,options)=>{calls++;assert.equal(String(input),'https://api.newscatcherapi.com/news-api/search');assert.equal(new Headers(options?.headers).get('x-api-key'),fakeKey);assert.equal(options?.redirect,'error');assert.doesNotMatch(options?.body as string,/synthetic-test-key/);return new Response('private provider details',{status:429});};
  await assert.rejects(requestPilotLane(0,NOW,fakeKey,fetcher),{message:'newscatcher_http_429'});assert.equal(calls,1);
});

test('the aggregate pilot budget includes failed and uncertain attempts',()=>{
  assert.doesNotThrow(()=>assertPilotBudget(1,[1,2]));assert.throws(()=>assertPilotBudget(1,[0,1,2]));assert.throws(()=>assertPilotBudget(3,[0]));assert.throws(()=>assertPilotBudget(0,[1,1]));
});

test('city follow-ups stay separate and require an explicitly expanded aggregate allowance',()=>{
  const city=pilotRequests(true);assert.equal(city.length,3);assert.match(city[0].body.q,/New York City/);assert.doesNotMatch(city[0].body.q,/Boston|San Francisco/);assert.match(city[1].body.q,/San Francisco/);assert.match(city[2].body.q,/Boston/);assert.throws(()=>assertPilotBudget(3,[0,1,2]));assert.doesNotThrow(()=>assertPilotBudget(3,[0,1,2],6));
});
