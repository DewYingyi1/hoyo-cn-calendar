import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {validateEvent,calendarNodes} from '../lib/calendar.mjs';
import {renderBuildBundle} from '../scripts/build.mjs';
import {approveImageEvidence,createImageEvidenceChecker} from '../lib/image-evidence.mjs';

const read=async n=>JSON.parse(await fs.readFile(new URL(`../data/${n}.json`,import.meta.url),'utf8'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const sameBytes=(a,b)=>JSON.stringify(Object.entries(a??{}).sort())===JSON.stringify(Object.entries(b??{}).sort());
const cases=[
  ['starrail','167547','cb620e8ef5828c000d2d1eb453cc71add78673c8e45c6b4550fdd64585a1244e',14,7],
  ['zzz','167568','59964f3b5b4c75f011e3b8d63fb9f6a9c7dcbabd6fc86cef9fa0b85e0d1735f2',1,17],
  ['zzz','167557','b98a924f0bd83d1e62b06b27e1636eaa23b641cfcaf11343dba939c3baf95509',2,2],
];
test('12月4日三篇历史人工审核完整绑定17图，当前证据允许后续重新审核',async()=>{
  const posts=await read('posts'),audit=await read('audit'),confirmations=await read('confirmations');
  for(const [game,id,digest,count,eventCount]of cases){
    const key=`${game}:website:${id}`,p=posts[key];
    const records=audit.filter(a=>a.game===game&&a.source==='website'&&a.postId===id&&a.digest===digest);
    assert.equal(records.length,1,key);const a=records[0];
    assert.equal(a.decision,'confirmed-official-body-and-all-images');assert.equal(Object.keys(a.imageBytes).length,count);
    assert.equal(sha(JSON.stringify(Object.keys(a.imageBytes))),a.imagesHash);
    assert.ok(Object.values(a.imageBytes).every(h=>/^[a-f0-9]{64}$/.test(h)));
    assert.deepEqual(a.evidenceUrls,[p.url,...Object.keys(a.imageBytes)]);
    assert.equal(a.calendarEventIds.length,eventCount);assert.equal(new Set(a.calendarEventIds).size,eventCount);
    assert.equal(p.imageEvidenceRequired,true);assert.equal(confirmations[key],p.reviewedDigest);
    assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest);assert.equal(p.confirmedImagesDigest,p.reviewedDigest);
    assert.equal(sha(JSON.stringify(Object.keys(p.confirmedImageBytes))),p.confirmedImagesHash);
    assert.ok(audit.some(x=>x.game===game&&x.source==='website'&&x.postId===id&&x.digest===p.reviewedDigest&&x.imagesHash===p.confirmedImagesHash&&sameBytes(x.imageBytes,p.confirmedImageBytes)));
  }
});
test('星铁三组角色/光锥与合并返场试用使用明确窗口，阿哈原有身份不重复',async()=>{
  const o=await read('overrides'),{final}=await renderBuildBundle({now:'2026-12-04T00:00:00Z'});
  const children=o.events.filter(e=>e.id.startsWith('starrail:website:167547:'));assert.equal(children.length,7);
  for(const e of children){validateEvent(e);assert.equal(e.start,'2026-12-02T12:00:00+08:00');assert.equal(e.end,'2026-12-22T15:00:00+08:00');assert.equal(calendarNodes(e).length,2);}
  assert.equal(children.filter(e=>e.category==='banner').length,6);assert.equal(children.filter(e=>e.category==='event').length,1);
  for(const suffix of ['aha','aha-lightcone','trial-aha']){
    const id=`starrail:website:167299:${suffix}`,e=final.find(e=>e.id===id);assert.ok(e);
    assert.equal(e.start,null);assert.equal(e.startText,'2026/11/11 4.7版本更新后');assert.equal(e.end,'2026-12-22T15:00:00+08:00');
    assert.equal(e.modified,'2026-11-10T08:27:12.666Z');assert.equal(e.sequence,0);
  }
  assert.equal(final.filter(e=>e.game==='starrail'&&e.title.includes('阿哈')&&e.end==='2026-12-22T15:00:00+08:00').length,3);
  assert.equal(final.some(e=>e.id==='starrail:website:167547'),false);
});
test('丽都城募任务/领奖与购买截止分开，不推算版本更新后',async()=>{
  const o=await read('overrides');
  for(const [suffix,end]of [['main','03:59'],['purchase','02:59']]){
    const e=o.events.find(e=>e.id===`zzz:website:167557:${suffix}`);assert.ok(e);validateEvent(e);
    assert.equal(e.start,null);assert.equal(e.startText,'3.4版本更新后');assert.equal(e.end,`2027-01-11T${end}:00+08:00`);assert.equal(calendarNodes(e).length,1);
  }
  assert.ok(o.replaceParentIds.includes('zzz:website:167557'));
});
test('更新公告独有日程保留到秒、预计维护、邮件语义，独立帖不重复',async()=>{
  const o=await read('overrides'),{final}=await renderBuildBundle({now:'2026-12-04T00:00:00Z'});
  const children=o.events.filter(e=>e.id.startsWith('zzz:website:167568:'));assert.equal(children.length,17);children.forEach(validateEvent);
  const get=suffix=>{const e=children.find(e=>e.id===`zzz:website:167568:${suffix}`);assert.ok(e,suffix);return e;};
  const windows={
    'event-surprise':['2027-01-01T10:00:00+08:00','2027-01-12T03:59:00+08:00'],
    'event-star':['2026-12-23T10:00:00+08:00','2027-01-12T03:59:00+08:00'],
    'event-tea':['2026-12-09T10:00:00+08:00','2027-01-04T03:59:00+08:00'],
    'event-bounty':['2026-12-14T04:00:00+08:00','2026-12-19T03:59:00+08:00'],
    'event-heart':['2026-12-16T10:00:00+08:00','2027-01-04T03:59:00+08:00'],
    'event-bangboo':['2026-12-23T10:00:00+08:00','2027-01-12T03:59:00+08:00'],
    'event-sound':['2026-12-23T10:00:00+08:00','2027-01-12T03:59:00+08:00'],
    'event-photo':['2027-01-01T10:00:00+08:00','2027-01-12T03:59:00+08:00'],
    'event-data':['2027-01-07T04:00:00+08:00','2027-01-12T03:59:00+08:00'],
    maintenance:['2026-12-02T06:00:00+08:00','2026-12-02T11:00:00+08:00'],
    'fix-compensation':[null,'2027-01-01T23:59:00+08:00'],
    'assault-phase-1':['2026-12-02T04:00:00+08:00',null],
  };
  for(const [suffix,window]of Object.entries(windows))assert.deepEqual([get(suffix).start,get(suffix).end],window,suffix);
  for(const suffix of ['auction','knight','outfit-day','outfit-bundle','outfit-robin']){
    const e=get(suffix);assert.equal(e.start,null);assert.equal(e.startText,'3.4版本更新后');
    assert.equal(e.end,suffix==='auction'?'2027-01-13T05:59:59+08:00':'2027-01-13T05:59:00+08:00');
  }
  assert.equal(get('maintenance').category,'maintenance');assert.match(get('maintenance').displayNotes,/预计/);
  assert.match(get('fix-compensation').displayNotes,/上线收取邮件/);assert.match(get('outfit-day').displayNotes,/不表示单品下架/);
  const keywords=new Map([['167524','3.4版本限时频段'],['167525','点映返礼'],['167543','戏梦不知归处'],['167550','特别访客'],['167555','全新放送'],['167558','潜能预演·惊雷飞羽']]);
  for(const [id,title]of keywords){assert.ok(final.find(e=>e.id===`zzz:website:${id}`));assert.equal(children.some(e=>e.title.includes(title)),false);}
  assert.equal(final.some(e=>e.id==='zzz:website:167568'||e.id==='zzz:website:167557'),false);
  assert.equal(children.some(e=>/回归丽都|停服更新补偿/.test(e.title)),false);
  assert.equal(new Set(final.map(e=>e.id)).size,final.length);
  for(const key of ['starrail:website:167547','zzz:website:167568','zzz:website:167557']){assert.ok(o.replaceParentIds.includes(key));assert.equal(o.suppressPostIds.includes(key),false);}
});
test('三篇人工证据分别检测仅正文、仅列表、仅字节变化且不永久抑制',async()=>{
  const posts=await read('posts');
  for(const [game,id]of cases){
    const ref=posts[`${game}:website:${id}`],urls=Object.keys(ref.confirmedImageBytes),now='2026-12-04T00:00:00.000Z';
    const stable=Object.fromEntries(urls.map(u=>[u,sha('stable '+u)]));
    const baseline=approveImageEvidence({...ref,digest:ref.reviewedDigest,observedImageBytes:stable,observedImageBytesDigest:ref.reviewedDigest,imageEvidenceError:null},ref.reviewedDigest);
    for(const mode of ['stable','body','list','bytes']){
      const images=mode==='list'?[...urls,`https://fastcdn.mihoyo.com/test-${id}.png`]:urls;
      const digest=mode==='body'?sha('future body '+id):baseline.reviewedDigest;
      const result=await createImageEvidenceChecker({request:async u=>new Response((mode==='bytes'?'changed ':'stable ')+u,{headers:{'content-type':'image/png'}}),attempts:1})({images},baseline,{expectedDigest:baseline.reviewedDigest,digest,now});
      assert.equal(result.needsReview,mode!=='stable',`${id}:${mode}`);
      if(mode==='body'){assert.equal(result.baselineMissing,true);assert.equal(result.listChanged,false);assert.equal(result.bytesChanged,false);}
      if(mode==='list'){assert.equal(result.listChanged,true);for(const u of urls)assert.equal(result.fields.observedImageBytes[u],stable[u]);}
      if(mode==='bytes'){assert.equal(result.bytesChanged,true);assert.equal(result.listChanged,false);assert.equal(result.baselineMissing,false);}
      if(mode!=='stable'){
        assert.equal(result.fields.imageEvidenceManualReview,true);
        const approved=approveImageEvidence({...baseline,...result.fields,digest,imagesHash:sha(JSON.stringify(images))},digest);
        assert.equal(approved.imageEvidencePending,false);assert.equal(approved.imageEvidenceManualReview,false);assert.equal(approved.confirmedImageBytesDigest,digest);
      }
    }
  }
});
test('本轮24项新订阅进入账本，两个已结束且首次收录的历史记录不补发节点',async()=>{
  const {publishedNodes}=await renderBuildBundle({now:'2026-12-04T00:00:00.000Z'});
  const keys=cases.map(([game,id])=>`${game}:website:${id}:`);
  const nodes=Object.values(publishedNodes).flat().filter(({event})=>keys.some(key=>event.id.startsWith(key)));
  assert.equal(nodes.length,64);assert.equal(new Set(nodes.map(({event})=>event.id)).size,24);
  for(const suffix of ['maintenance','assault-phase-1'])assert.equal(nodes.some(({event})=>event.id===`zzz:website:167568:${suffix}`),false);
  assert.ok(nodes.some(({event,node})=>event.id==='zzz:website:167568:auction'&&node.start==='2027-01-13T05:59:59+08:00'));
});
