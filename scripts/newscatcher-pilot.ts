/** Offline by default. --run --confirmed-free-plan makes at most three requests,
 * using only NEWSCATCHER_API_KEY from the existing local development environment.
 * Never logs credentials or raw provider errors; does not invoke OpenAI or deploy.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { canonicalizeHttpsUrl } from '../lib/atlas/server/provenance';
import { withinReportWindow } from '../lib/atlas/server/report-dates';

const NATIONAL = ['apnews.com','reuters.com','npr.org','pbs.org','cbsnews.com','abcnews.com','nbcnews.com','nytimes.com','washingtonpost.com','wsj.com','bloomberg.com','ft.com','axios.com','politico.com','propublica.org'];
const METRO = ['gothamist.com','thecity.nyc','ny1.com','sfchronicle.com','latimes.com','bostonglobe.com','wbur.org','wbez.org','chicagotribune.com','inquirer.com','seattletimes.com','calmatters.org','texastribune.org'];
const INDUSTRY = ['statnews.com','kffhealthnews.org','scientificamerican.com','sciencenews.org','arstechnica.com','technologyreview.com','techcrunch.com','variety.com','hollywoodreporter.com','deadline.com'];
const WORLD = ['bbc.com','bbc.co.uk','theguardian.com','aljazeera.com','dw.com','france24.com'];
const LANES = [
  { name:'us-impact', q:'Major US developments in government, law, housing, healthcare, jobs, household costs and the economy', sources:NATIONAL },
  { name:'urban-life', q:'Housing, transit, schools, public health, climate and cultural policy in New York City, San Francisco, Boston, Chicago and Washington DC', sources:[...NATIONAL,...METRO] },
  { name:'work-culture-world', q:'Consequential US and world news for American professionals: technology, science, medicine, jobs, business, film, arts, trade and diplomacy', sources:[...NATIONAL,...INDUSTRY,...WORLD] },
] as const;
const CITY_LANES = [
  {name:'new-york-city',q:'New York City local government, housing and public transit news',sources:['gothamist.com','thecity.nyc','ny1.com','nytimes.com','cbsnews.com','apnews.com','reuters.com']},
  {name:'san-francisco',q:'San Francisco local government, housing and public transit news',sources:['sfchronicle.com','calmatters.org','kqed.org','mercurynews.com','cbsnews.com','apnews.com','reuters.com']},
  {name:'boston',q:'Boston local government, housing and public transit news',sources:['bostonglobe.com','wbur.org','boston.com','gbh.org','cbsnews.com','apnews.com','reuters.com']},
] as const;
export function pilotRequests(cities=false) {
  return (cities?CITY_LANES:LANES).map(lane=>({name:lane.name,body:{q:lane.q,languages:['en'],sources:[...lane.sources],search_window:'24h',effort:'medium',content_type:'news',collapse:'story',sort_by:'relevancy',limit:50}}));
}
const ArticleSchema=z.object({title:z.string().min(1).max(2000),url:z.string().max(4096),published_at:z.string().datetime({offset:true}),language:z.string(),source:z.object({domain:z.string(),name:z.string().nullish()}),snippet:z.string().nullish(),summary:z.string().nullish(),content_type:z.string(),story:z.object({id:z.string(),newsrooms:z.number().optional()}).nullish()});
export type PilotArticle={title:string;url:string;publisher:string;publisherName:string;publishedAt:string;preview:string;summary:string;storyId:string|null;cityMentions:string[];topics:string[]};
export function inspectPilotResponse(value:unknown,now:number,allowedDomains:readonly string[]) {
  const envelope=z.object({results:z.array(z.unknown()).max(50)}).safeParse(value);
  if(!envelope.success)throw new Error('newscatcher_invalid_response');
  const articles:PilotArticle[]=[],seen=new Set<string>();
  const rejected={malformed:0,unsafe:0,unapprovedSource:0,date:0,nonEnglishOrOpinion:0,duplicate:0};
  for(const raw of envelope.data.results){
    const parsed=ArticleSchema.safeParse(raw);if(!parsed.success){rejected.malformed++;continue;}
    const item=parsed.data,url=canonicalizeHttpsUrl(item.url);
    if(!url||new URL(url).port||new URL(url).pathname==='/'){rejected.unsafe++;continue;}
    const publisher=new URL(url).hostname;
    if(!allowedDomains.some(domain=>publisher===domain||publisher.endsWith('.'+domain))){rejected.unapprovedSource++;continue;}
    if(item.language!=='en'||!['news_report','analysis','interview'].includes(item.content_type)){rejected.nonEnglishOrOpinion++;continue;}
    const publishedAt=new Date(item.published_at).toISOString();
    if(!withinReportWindow(publishedAt,now)){rejected.date++;continue;}
    if(seen.has(url)){rejected.duplicate++;continue;}seen.add(url);
    const preview=(item.snippet??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,300);
    const summary=(item.summary??'').replace(/\s+/g,' ').trim().slice(0,600);
    const text=item.title+' '+summary+' '+preview;
    const cityMentions=[['New York',/\b(?:New York|NYC|Brooklyn|Manhattan)\b/i],['San Francisco',/\b(?:San Francisco|Bay Area)\b/i],['Boston',/\bBoston\b/i],['Chicago',/\bChicago\b/i],['Washington, DC',/\b(?:Washington,? D\.?C\.?|District of Columbia)\b/i]].filter(([,rule])=>(rule as RegExp).test(text)).map(([name])=>name as string);
    const topics=[['housing/transit',/\b(?:housing|zoning|rent|transit|subway|commut\w*)\b/i],['health/science',/\b(?:health\w*|medic\w*|scien\w*|research\w*)\b/i],['technology/work',/\b(?:technology|AI|software|jobs|labor|workforce)\b/i],['business/economy',/\b(?:econom\w*|business|trade|inflation|wages|finance)\b/i],['arts/culture',/\b(?:film|theat\w*|museums?|arts|culture)\b/i],['international',/\b(?:diplomacy|conflict|ceasefire|war|sanctions|humanitarian)\b/i]].filter(([,rule])=>(rule as RegExp).test(text)).map(([name])=>name as string);
    articles.push({title:item.title.slice(0,240),url,publisher,publisherName:(item.source.name??publisher).slice(0,120),publishedAt,preview,summary,storyId:item.story?.id??null,cityMentions,topics});
  }
  return{received:envelope.data.results.length,articles,rejected};
}
export async function requestPilotLane(index:number,now:number,apiKey:string,fetcher:typeof fetch=fetch,cities=false){
  const lane=(cities?CITY_LANES:LANES)[index],request=pilotRequests(cities)[index];
  if(!lane||!apiKey.trim())throw new Error('newscatcher_pilot_not_configured');
  let response:Response;
  try{response=await fetcher('https://api.newscatcherapi.com/news-api/search',{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),headers:{'Content-Type':'application/json','x-api-key':apiKey},body:JSON.stringify(request.body)});}catch{throw new Error('newscatcher_transport_failed');}
  if(!response.ok){await response.body?.cancel();throw new Error(`newscatcher_http_${response.status}`);}
  const reader=response.body?.getReader();if(!reader)throw new Error('newscatcher_empty_response');
  const chunks:Uint8Array[]=[];let bytes=0;
  try{for(;;){const{done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>4*1024*1024){await reader.cancel();throw new Error('newscatcher_response_too_large');}chunks.push(value);}}finally{reader.releaseLock();}
  let payload:unknown;try{payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('newscatcher_invalid_json');}
  return{name:lane.name,...inspectPilotResponse(payload,now,lane.sources)};
}
export function assertPilotBudget(used:number,selected:number[],limit=3){
  if(!Number.isInteger(used)||used<0||!selected.length||selected.some(index=>!Number.isInteger(index)||index<0||index>=LANES.length)||new Set(selected).size!==selected.length||!Number.isInteger(limit)||limit<3||limit>6||used+selected.length>limit)throw new Error('newscatcher_pilot_request_limit');
}
async function main(){
  const now=Date.now(),cities=process.argv.includes('--cities'),lanes=cities?CITY_LANES:LANES;
  if(!process.argv.includes('--run')){console.log(JSON.stringify({mode:'offline',requests:pilotRequests(cities),maxRequests:3,estimatedCashCost:0,requiresConfirmedFreePlan:true,humanQualityReviewRequired:true},null,2));return;}
  if(!process.argv.includes('--confirmed-free-plan'))throw new Error('Confirm the no-payment free plan before running.');
  const {loadEnvConfig}=await import('@next/env');loadEnvConfig(process.cwd(),true);
  if (!process.env.NEWSCATCHER_API_KEY) {
    try { process.loadEnvFile('.env.newscatcher.local'); } catch { /* A missing private key file is reported below. */ }
  }
  const apiKey=process.env.NEWSCATCHER_API_KEY;if(!apiKey)throw new Error('NEWSCATCHER_API_KEY is not configured locally.');
  const output=path.resolve('data/news-source-pilot',new Date(now).toISOString().replace(/[:.]/g,'-'));
  await mkdir(output,{recursive:true,mode:0o700});
  const ledgerPath=path.resolve('data/news-source-pilot/approved-pilot-ledger.json');
  let ledger:{limit:number;calls:Array<Record<string,unknown>>};
  try{ledger=JSON.parse(await readFile(ledgerPath,'utf8'));}catch{throw new Error('newscatcher_pilot_ledger_required');}
  const laneArgument=process.argv.find(value=>value.startsWith('--lanes='));
  const selected=laneArgument?laneArgument.slice(8).split(',').map(Number):[0,1,2];
  assertPilotBudget(ledger.calls.length,selected,ledger.limit);
  const results=[];
  for(const index of selected){
    if(results.length)await new Promise(resolve=>setTimeout(resolve,1100));
    const record:Record<string,unknown>={attempt:ledger.calls.length+1,lane:lanes[index].name,status:'started',at:new Date().toISOString()};
    ledger.calls.push(record);await writeFile(ledgerPath,JSON.stringify(ledger,null,2),{mode:0o600});
    let result:Awaited<ReturnType<typeof requestPilotLane>>;
    try{result=await requestPilotLane(index,now,apiKey,fetch,cities);}catch(error){record.status='failed';record.issue=error instanceof Error&&/^newscatcher_[a-z0-9_]+$/.test(error.message)?error.message:'request_failed';await writeFile(ledgerPath,JSON.stringify(ledger,null,2),{mode:0o600});throw error;}
    record.status='completed';record.received=result.received;record.accepted=result.articles.length;
    await writeFile(ledgerPath,JSON.stringify(ledger,null,2),{mode:0o600});
    results.push(result);
    await writeFile(path.join(output,`${result.name}.json`),JSON.stringify(result,null,2),{mode:0o600});
    console.log(JSON.stringify({lane:result.name,received:result.received,accepted:result.articles.length,publishers:new Set(result.articles.map(a=>a.publisher)).size,rejected:result.rejected}));
  }
  const unique=new Map(results.flatMap(r=>r.articles).map(a=>[a.url,a]));
  const summary={requests:selected.length,aggregatePilotRequests:ledger.calls.length,cashCost:0,uniqueArticles:unique.size,publishers:new Set([...unique.values()].map(a=>a.publisher)).size,humanQualityReviewRequired:true,note:'City/topic matches are review aids, not proof of relevance or quality. No app integration or OpenAI call was made.'};
  await writeFile(path.join(output,'summary.json'),JSON.stringify(summary,null,2),{mode:0o600});console.log(JSON.stringify(summary));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){void main().catch(error=>{const safe=error instanceof Error&&/^(?:newscatcher_[a-z0-9_]+|NEWSCATCHER_API_KEY is not configured locally\.|Confirm the no-payment free plan before running\.)$/.test(error.message)?error.message:'newscatcher_pilot_failed';console.error(safe);process.exitCode=1;});}
