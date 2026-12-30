import assert from 'node:assert/strict';
import test from 'node:test';
import { loadReportPublishedAt, reportPublicationTime } from '../lib/atlas/server/report-metadata';
const date='2026-12-30T08:00:00-0500';
test('publication metadata accepts explicit dates and ignores modified or date-only values',()=>{
  assert.equal(reportPublicationTime(`<meta content="${date}" property="article:published_time">`),'2026-12-30T13:00:00.000Z');
  assert.equal(reportPublicationTime(`<script type="application/ld+json">${JSON.stringify({'@graph':[{'@type':['Article','NewsArticle'],datePublished:date,dateModified:'2026-12-31T12:00:00Z'}]})}</script>`),'2026-12-30T13:00:00.000Z');
  for(const value of ['<meta property="article:modified_time" content="'+date+'">','<script type="application/ld+json">{"@type":"Article","datePublished":"2026-12-30"}</script>','<script type="application/ld+json">broken</script>']) assert.equal(reportPublicationTime(value),null);
});
test('known-publisher redirects remain bounded and each destination is validated',async()=>{
  const urls:string[]=[];
  const fetcher:typeof fetch=async input=>{urls.push(String(input));return urls.length===1?new Response(null,{status:301,headers:{location:'https://www.cbsnews.com/news/report'}}):new Response(`<meta property="article:published_time" content="${date}">`,{headers:{'content-type':'text/html'}});};
  assert.equal(await loadReportPublishedAt('https://cbsnews.com/news/report',new AbortController().signal,['cbsnews.com'],fetcher),'2026-12-30T13:00:00.000Z');assert.equal(urls.length,2);
  let calls=0;
  const escape:typeof fetch=async()=>{calls++;return new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}});};
  assert.equal(await loadReportPublishedAt('https://cbsnews.com/news/report',new AbortController().signal,['cbsnews.com'],escape),null);assert.equal(calls,1);
});
test('unsafe and unapproved links never fetch; blocks and unsupported pages fail closed',async()=>{
  let calls=0;const fetcher:typeof fetch=async()=>{calls++;return new Response('blocked',{status:403});};
  for(const url of ['http://cbsnews.com/report','https://cbsnews.com.attacker.example/report','https://localhost/report','https://cbsnews.com/','https://user:password@cbsnews.com/report','https://cbsnews.com:8443/report'])assert.equal(await loadReportPublishedAt(url,new AbortController().signal,['cbsnews.com'],fetcher),null);
  assert.equal(calls,0);assert.equal(await loadReportPublishedAt('https://cbsnews.com/news/report',new AbortController().signal,['cbsnews.com'],fetcher),null);assert.equal(calls,1);
});
