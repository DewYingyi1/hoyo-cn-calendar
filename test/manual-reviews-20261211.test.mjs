import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {renderBuildBundle} from '../scripts/build.mjs';
import {parsePost} from '../lib/parser.mjs';
import {approveImageEvidence,createImageEvidenceChecker} from '../lib/image-evidence.mjs';
import {confirmedImages} from '../lib/review.mjs';

const read=async n=>JSON.parse(await fs.readFile(new URL(`../data/${n}.json`,import.meta.url),'utf8'));
const key='genshin:website:167641';
const digest='3545d75bc1bdde1afd138a9ef6ed6a17e664bf7f9a78c0bbe7011c25efaf9593';
const imagesHash='aa3de418bff623fb7a296d8afae21db00f146ae9cb7ee38dbe3ed4ae9ac11513';
const imageSha='a03dd513db20c560349b4e8f1766983e1bfbbf281ab97e919b65c9c62a5042fa';
const url='https://ys.mihoyo.com/main/news/detail/167641';
const sha=value=>createHash('sha256').update(value).digest('hex');
const relevant=a=>a.game==='genshin'&&a.source==='website'&&a.postId==='167641';
const sameBytes=(a,b)=>JSON.stringify(Object.entries(a??{}).sort())===JSON.stringify(Object.entries(b??{}).sort());

test('167641保留全文及唯一原图的历史审核，当前批准基线必须有对应证据',async()=>{
  const audit=await read('audit'),posts=await read('posts'),confirmations=await read('confirmations');
  const historical=audit.filter(a=>relevant(a)&&a.digest===digest&&a.imagesHash===imagesHash&&sameBytes(a.imageBytes,{[a.evidenceUrls?.[1]]:imageSha}));
  assert.ok(historical.length>=1);const a=historical[0];
  assert.equal(a.decision,'confirmed-official-body-and-all-images');assert.equal(a.scheduleDecision,'no-calendar-event');
  assert.deepEqual(a.calendarEventIds,[]);assert.equal(sha(JSON.stringify(Object.keys(a.imageBytes))),imagesHash);
  assert.deepEqual(a.evidenceUrls,[url,...Object.keys(a.imageBytes)]);assert.match(a.notes,/2026年12月04日起/);
  const p=posts[key];assert.equal(p.imageEvidenceRequired,true);assert.equal(confirmations[key],p.reviewedDigest);
  assert.equal(p.confirmedImagesDigest,p.reviewedDigest);assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest);
  assert.equal(sha(JSON.stringify(Object.keys(p.confirmedImageBytes))),p.confirmedImagesHash);
  assert.ok(audit.some(x=>relevant(x)&&x.digest===p.reviewedDigest&&x.imagesHash===p.confirmedImagesHash&&sameBytes(x.imageBytes,p.confirmedImageBytes)));
});

test('本次仅日期的站点上线确认不造时间节点，也不永久抑制未来新日程',async t=>{
  const posts=await read('posts'),overrides=await read('overrides'),p=posts[key];
  // 历史结论只约束本次已审版本，不锁死后续官方变更或全局待审数量。
  if(p.reviewedDigest!==digest||p.confirmedImagesHash!==imagesHash||Object.values(p.confirmedImageBytes).length!==1||Object.values(p.confirmedImageBytes)[0]!==imageSha){
    t.skip('当前人工批准版本已更新；本项只约束2026-12-11已审版本');return;
  }
  for(const list of [overrides.suppressPostIds,overrides.replaceParentIds])assert.equal((list??[]).some(id=>String(id)===key||String(id)==='167641'),false);
    const {final,publishedNodes}=await renderBuildBundle({now:'2026-12-11T00:00:00.000Z'});
    assert.equal(final.some(e=>e.id===key||e.id.startsWith(key+':')||e.url===url),false);
    assert.equal(Object.values(publishedNodes).flat().some(({event})=>event.id===key||event.id.startsWith(key+':')),false);
});

test('日期起及陆续开放不被转换成零点、公告发布时间或猜测截止',()=>{
  const result=parsePost({id:'date-only-fixture',game:'genshin',official:true,title:'纪念站现已上线',url:'https://example.invalid/date-only',published:'2026-12-04T12:45:00.000Z',text:'〓活动时间〓\n2026年12月04日起\n后续篇章将陆续免费开放。\n〓参与条件〓\n冒险等阶≥1级',images:[]});
  assert.equal(result.event,undefined);assert.equal(result.review?.reason,'未取得唯一带标签的明确时间段');
});

test('167641的仅正文、仅图片列表、仅字节变化均须重新审核',async()=>{
  const p=(await read('posts'))[key],urls=Object.keys(p.confirmedImageBytes),now='2026-12-11T00:00:00.000Z';
  const stable=Object.fromEntries(urls.map(u=>[u,sha('stable '+u)]));
  const baseline=approveImageEvidence({...p,digest:p.reviewedDigest,observedImageBytes:stable,observedImageBytesDigest:p.reviewedDigest,imageEvidenceError:null},p.reviewedDigest);
  for(const mode of ['stable','body','list','bytes']){
    const images=mode==='list'?[...urls,'https://fastcdn.mihoyo.com/fixture-167641.png']:urls;
    const currentDigest=mode==='body'?sha('future body 167641'):baseline.reviewedDigest;
    const result=await createImageEvidenceChecker({request:async u=>new Response((mode==='bytes'?'changed ':'stable ')+u,{headers:{'content-type':'image/png'}}),attempts:1})({images},baseline,{expectedDigest:baseline.reviewedDigest,digest:currentDigest,now});
    assert.equal(result.needsReview,mode!=='stable',mode);
    assert.equal(confirmedImages(baseline,baseline.reviewedDigest,sha(JSON.stringify(images))).changed,mode==='list');
    if(mode==='body'){assert.equal(result.baselineMissing,true);assert.equal(result.bytesChanged,false);assert.equal(result.listChanged,false);}
    if(mode==='list'){assert.equal(result.listChanged,true);for(const u of urls)assert.equal(result.fields.observedImageBytes[u],stable[u]);}
    if(mode==='bytes'){assert.equal(result.bytesChanged,true);assert.equal(result.listChanged,false);assert.equal(result.baselineMissing,false);}
    if(mode!=='stable')assert.equal(result.fields.imageEvidenceManualReview,true);
  }
});
