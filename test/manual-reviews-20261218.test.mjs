import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {renderBuildBundle} from '../scripts/build.mjs';
import {validateEvent,calendarNodes} from '../lib/calendar.mjs';
import {approveImageEvidence,createImageEvidenceChecker} from '../lib/image-evidence.mjs';
import {confirmedImages} from '../lib/review.mjs';

// 2026-12-18 本轮九帖审核契约：168340/168339/168337/168334/168333/168332/168331/168325/168365。
// 只约束本轮证据、相对开始不猜与既定节点范围；不断言全局待审数、其他游戏状态或整体事件总数。
const read=async n=>JSON.parse(await fs.readFile(new URL(`../data/${n}.json`,import.meta.url),'utf8'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const sameBytes=(a,b)=>JSON.stringify(Object.entries(a??{}).sort())===JSON.stringify(Object.entries(b??{}).sort());
const k=id=>`genshin:website:${id}`;
const ids=['168340','168339','168337','168334','168333','168332','168331','168325','168365'];
const now='2026-12-18T00:00:00.000Z';
const bannerEnd='2027-01-05T17:59:00+08:00';
const startText='7.3版本更新后';
// 168334由主代理选定独立父事件ID；:archon-reward子事件为允许的等价写法，二者恰居其一。
const resolve334=o=>{
  const found=o.events.filter(e=>e.id===k('168334')||e.id===`${k('168334')}:archon-reward`);
  assert.equal(found.length,1,'168334恰有一个节点（独立父事件或:archon-reward子事件）');
  return found[0].id;
};
const expectedEvents=o=>[
  k('168331'),`${k('168331')}:trial`,k('168332'),k('168333'),resolve334(o),
  `${k('168337')}:battle-pass`,`${k('168337')}:battle-pass-purchase`,
  `${k('168340')}:wind-song`,`${k('168340')}:abyssal-war`,`${k('168340')}:abyssal-war-outburst`,
];
const auditOf=(audit,id,digest)=>audit.filter(a=>a.game==='genshin'&&a.source==='website'&&a.postId===id&&a.digest===digest);

test('12月18日九帖各有一条唯一当前digest审核，证据URL保序且imagesHash/SHA与人工基线完整绑定',async()=>{
  const posts=await read('posts'),audit=await read('audit'),confirmations=await read('confirmations'),overrides=await read('overrides');
  const nodesOf=id=>expectedEvents(overrides).filter(e=>e===k(id)||e.startsWith(`${k(id)}:`)).sort();
  let imageTotal=0;
  for(const id of ids){
    const key=k(id),p=posts[key];assert.ok(p,key);
    assert.equal(p.imageEvidenceRequired,true,`${key}: 本轮应绑定图片证据基线`);
    assert.match(String(p.reviewedDigest),/^[a-f0-9]{64}$/,`${key}: 缺当前人工确认digest`);
    assert.equal(confirmations[key],p.reviewedDigest,`${key}: confirmations须与reviewedDigest一致`);
    assert.equal(p.confirmedImagesDigest,p.reviewedDigest,key);
    assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest,key);
    assert.equal(sha(JSON.stringify(Object.keys(p.confirmedImageBytes))),p.confirmedImagesHash,`${key}: 基线图片列表SHA绑定`);
    const urls=Object.keys(p.confirmedImageBytes);
    assert.ok(urls.length,`${key}: 人工基线须含至少一张图片`);
    imageTotal+=urls.length;
    if(!p.imageEvidencePending){
      assert.equal(p.digest,p.reviewedDigest,`${key}: 批准后观察应回到当前基线`);
      assert.equal(p.imagesHash,p.confirmedImagesHash,key);
      assert.notEqual(p.imageEvidenceManualReview,true,key);
    }else assert.ok(p.digest!==p.reviewedDigest||p.imageEvidenceManualReview===true||p.imageEvidenceError,`${key}: 待审须保留差异、人工锁或失败原因`);
    const records=auditOf(audit,id,p.reviewedDigest);
    assert.equal(records.length,1,`${key}: 当前digest审核必须唯一（历史可保留，不得重复同digest）`);
    const a=records[0];
    assert.match(String(a.decision),/^(?:re)?confirmed/,`${key}: 审核结论应为人工确认类`);
    assert.equal(a.imagesHash,p.confirmedImagesHash,key);
    assert.ok(sameBytes(a.imageBytes,p.confirmedImageBytes),`${key}: 审核imageBytes须与当前基线一致`);
    assert.deepEqual(a.evidenceUrls,[p.url,...Object.keys(a.imageBytes)],`${key}: evidenceUrls须帖URL在前并按图片键保序`);
    assert.equal(new Set(a.evidenceUrls).size,a.evidenceUrls.length,key);
    assert.ok(Object.values(a.imageBytes).every(h=>/^[a-f0-9]{64}$/.test(h)),`${key}: 每图须为SHA-256字节摘要`);
    assert.equal(sha(JSON.stringify(Object.keys(a.imageBytes))),a.imagesHash,key);
    assert.deepEqual([...new Set(a.calendarEventIds)].sort(),nodesOf(id),`${key}: calendarEventIds须恰等于本轮为该帖创建的事件节点`);
  }
  assert.equal(imageTotal,17,'九帖人工基线合计17张图');
});

test('九帖合成字节夹具分别隔离仅正文、仅图片列表、仅字节变化并检查人工锁，显式批准后稳定通过',async()=>{
  const posts=await read('posts');
  for(const id of ids){
    const key=k(id),p=posts[key];
    assert.ok(p&&/^[a-f0-9]{64}$/.test(String(p.reviewedDigest)),`${key}: 当前基线尚未人工确认`);
    assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest,key);
    const urls=Object.keys(p.confirmedImageBytes);
    assert.ok(urls.length,`${key}: 无已绑定图片列表，夹具无法隔离`);
    const stable=Object.fromEntries(urls.map(u=>[u,sha(`stable ${key} ${u}`)]));
    const baseline=approveImageEvidence({...p,digest:p.reviewedDigest,imagesHash:p.confirmedImagesHash,
      observedImageBytes:stable,observedImageBytesDigest:p.reviewedDigest,imageEvidenceError:null},p.reviewedDigest);
    for(const mode of ['stable','body','list','bytes']){
      const images=mode==='list'?[...urls,`https://fastcdn.mihoyo.com/fixture-${id}.png`]:urls;
      const digest=mode==='body'?sha(`future body ${id}`):baseline.reviewedDigest;
      const request=async u=>new Response(`${mode==='bytes'?'changed':'stable'} ${key} ${u}`,{headers:{'content-type':'image/png'}});
      const result=await createImageEvidenceChecker({request,attempts:1})({images},baseline,{expectedDigest:baseline.reviewedDigest,digest,now});
      assert.equal(result.needsReview,mode!=='stable',`${key}:${mode}: needsReview`);
      assert.equal(confirmedImages(baseline,baseline.reviewedDigest,sha(JSON.stringify(images))).changed,mode==='list',`${key}:${mode}: 列表哈希对照`);
      if(mode==='stable'){
        assert.equal(result.fields.imageEvidencePending,false,key);
        assert.equal(result.fields.imageEvidenceManualReview,false,key);
        assert.deepEqual(result.fields.observedImageBytes,stable,`${key}: stable: 观察字节须与夹具一致`);
        continue;
      }
      assert.equal(result.fields.imageEvidenceManualReview,true,`${key}:${mode}: 应落人工锁`);
      assert.equal(result.fields.imageEvidencePending,true,`${key}:${mode}`);
      if(mode==='body'){assert.equal(result.baselineMissing,true,`${key}: body`);assert.equal(result.bytesChanged,false,`${key}: body`);assert.equal(result.listChanged,false,`${key}: body`);}
      if(mode==='list'){assert.equal(result.listChanged,true,`${key}: list`);for(const u of urls)assert.equal(result.fields.observedImageBytes[u],stable[u],`${key}: list`);}
      if(mode==='bytes'){assert.equal(result.bytesChanged,true,`${key}: bytes`);assert.equal(result.listChanged,false,`${key}: bytes`);assert.equal(result.baselineMissing,false,`${key}: bytes`);}
      const changed={...baseline,...result.fields,digest,imagesHash:sha(JSON.stringify(images))};
      const later=await createImageEvidenceChecker({attempts:1,request:async()=>{throw new TypeError('synthetic network failure');}})({images},changed,{expectedDigest:baseline.reviewedDigest,digest,now});
      assert.equal(later.fields.imageEvidenceManualReview,true,`${key}:${mode}: 后续网络故障不得清除人工锁`);
      assert.equal(later.needsReview,true,`${key}:${mode}`);
      const approved=approveImageEvidence(changed,digest);
      assert.equal(approved.imageEvidencePending,false,`${key}:${mode}`);
      assert.equal(approved.imageEvidenceManualReview,false,`${key}:${mode}`);
      assert.equal(approved.confirmedImagesDigest,digest,`${key}:${mode}`);
      assert.equal(approved.confirmedImageBytesDigest,digest,`${key}:${mode}`);
      const after=await createImageEvidenceChecker({request,attempts:1})({images},approved,{expectedDigest:digest,digest,now});
      assert.equal(after.needsReview,false,`${key}:${mode}: 显式批准后应稳定通过`);
    }
  }
});

test('168331/168332/168333各仅一条banner父事件且开始不猜，168331两组试身手合并为一条:trial',async()=>{
  const overrides=await read('overrides'),posts=await read('posts');
  for(const [id,keyword] of [['168331','极夜初晓时'],['168332','奉星执仪'],['168333','神铸赋形']]){
    const evs=overrides.events.filter(e=>e.id===k(id)||e.id.startsWith(`${k(id)}:`));
    const parent=evs.find(e=>e.id===k(id));
    assert.ok(parent,`${k(id)}: banner父事件须存在`);
    validateEvent(parent);
    assert.equal(parent.category,'banner',k(id));
    assert.ok(parent.title.includes(keyword),`${k(id)}: 标题应含${keyword}`);
    assert.equal(parent.start,null,`${k(id)}: 「版本更新后」不得猜成时刻`);
    assert.equal(parent.startText,startText,k(id));
    assert.equal(parent.end,bannerEnd,k(id));
    assert.equal(parent.url,posts[k(id)].url,k(id));
    assert.equal(evs.filter(e=>e.category==='banner').length,1,`${k(id)}: 祈愿父事件不重复`);
  }
  assert.equal(overrides.events.filter(e=>e.id===k('168331')||e.id.startsWith(`${k('168331')}:`)).length,2,'168331仅父事件与:trial两条');
  const trial=overrides.events.find(e=>e.id===`${k('168331')}:trial`);
  assert.ok(trial,'168331:trial 须存在（两组试身手合并，不造两条）');
  validateEvent(trial);
  assert.equal(trial.start,null,'168331:trial: 开始不猜');
  assert.equal(trial.startText,startText);
  assert.equal(trial.end,bannerEnd,'试身手截止与祈愿开启期间一致');
  assert.match(trial.title,/试身手/);
  assert.equal(trial.url,posts[k('168331')].url);
});

test('168334独立父事件（或:archon-reward子事件）至2027-01-26 14:59，168337纪行与购买截止真实存在且仅两条',async()=>{
  const overrides=await read('overrides'),posts=await read('posts');
  const found334=overrides.events.filter(e=>e.id===k('168334')||e.id===`${k('168334')}:archon-reward`);
  assert.equal(found334.length,1,'168334恰有一个魔神任务奖励节点，不重复');
  const e334=found334[0];validateEvent(e334);
  assert.equal(e334.start,null,'168334: 开始不猜');
  assert.equal(e334.startText,startText);
  assert.equal(e334.end,'2027-01-26T14:59:00+08:00','168334');
  assert.equal(e334.url,posts[k('168334')].url,'168334');
  const evs337=overrides.events.filter(e=>e.id===k('168337')||e.id.startsWith(`${k('168337')}:`));
  assert.equal(evs337.length,2,'168337拆分后仅纪行与购买截止两条，不保留父节点');
  const get=s=>{const e=evs337.find(x=>x.id===`${k('168337')}:${s}`);assert.ok(e,`168337:${s} 须真实存在`);validateEvent(e);return e;};
  const bp=get('battle-pass'),bpp=get('battle-pass-purchase');
  assert.equal(bp.start,null,'battle-pass: 开始不猜');assert.equal(bpp.start,null,'battle-pass-purchase: 开始不猜');
  if(bp.startText!==undefined)assert.equal(bp.startText,startText);
  assert.equal(bpp.startText,undefined,'购买截止是绝对时刻，购买项不标相对开始');
  assert.equal(bp.end,'2027-01-25T03:59:00+08:00','battle-pass截止');
  assert.equal(bpp.end,'2027-01-25T02:59:00+08:00','购买截止比纪行开放结束早一小时，分开不合并');
  assert.match(bp.title,/纪行/);assert.equal(bp.url,posts[k('168337')].url);assert.equal(bpp.url,posts[k('168337')].url);
  const replaced=(overrides.replaceParentIds??[]).map(String);
  if(replaced.includes(k('168337'))){
    assert.equal((overrides.suppressPostIds??[]).map(String).includes(k('168337')),false,'被替换父帖不得同时永久抑制');
    const {final}=await renderBuildBundle({now});
    assert.equal(final.some(e=>e.id===k('168337')),false,'替换后final不得出现168337父节点');
    assert.ok(final.some(e=>e.id===bp.id)&&final.some(e=>e.id===bpp.id),'replaceParentIds含168337时两个子事件必须进入final');
  }
});

test('168340速递仅新增风之歌、幽境危战及紊乱爆发期三条独有日程，不重复礼包/魔神奖励/纪行/祈愿且audit写明礼包排除理由',async()=>{
  const overrides=await read('overrides'),posts=await read('posts'),audit=await read('audit');
  const children=overrides.events.filter(e=>e.id===k('168340')||e.id.startsWith(`${k('168340')}:`));
  assert.equal(children.length,3,'168340仅:wind-song/:abyssal-war/:abyssal-war-outburst三条，不造父节点');
  const get=s=>{const e=children.find(x=>x.id===`${k('168340')}:${s}`);assert.ok(e,`168340:${s} 须存在`);validateEvent(e);return e;};
  const ws=get('wind-song'),ab=get('abyssal-war'),ao=get('abyssal-war-outburst');
  assert.equal(ws.category,'event');assert.match(ws.title,/风之歌与花之名/);
  assert.equal(ws.start,'2026-12-31T10:00:00+08:00');assert.equal(ws.end,'2027-01-18T03:59:00+08:00');
  assert.equal(ab.start,'2026-12-23T10:00:00+08:00');assert.equal(ab.end,'2027-01-26T03:59:00+08:00');
  assert.equal(ao.start,'2026-12-23T10:00:00+08:00');assert.equal(ao.end,'2027-01-02T03:59:00+08:00');
  for(const e of children){
    assert.equal(e.category==='banner',false,`${e.id}: 祈愿已由168331-168333父事件覆盖，不得重复`);
    assert.equal(/礼包|archon|battle-pass|challenge-record/.test(`${e.id}${e.title}`),false,`${e.id}: 不得重复礼包/魔神奖励/纪行`);
    assert.equal(e.url,posts[k('168340')].url,e.id);
    assert.equal(calendarNodes(e).length,2,`${e.id}: 精确起止应产出两节点`);
  }
  const p=posts[k('168340')];
  const records=auditOf(audit,'168340',p.reviewedDigest);
  assert.equal(records.length,1,'168340当前digest审核唯一');
  const notes=String(records[0]?.notes??'');
  assert.match(notes,/礼包/,'audit须写明第52/54期商城付费礼包按既有政策排除');
  assert.ok(notes.includes('52')&&notes.includes('54'),'audit须同时点名52期与54期礼包排除理由（沿袭166263既有政策）');
});

test('168325不新增维护事件、168339仅版本期间、168365汇总不造节点且二者不永久抑制未来变更',async()=>{
  const overrides=await read('overrides');
  for(const id of ['168325','168339','168365'])
    assert.equal(overrides.events.some(e=>e.id===k(id)||e.id.startsWith(`${k(id)}:`)),false,`${id}: 本轮不创建任何事件节点`);
  for(const id of ['168339','168365'])for(const list of [overrides.suppressPostIds,overrides.replaceParentIds])
    assert.equal((list??[]).map(String).some(v=>v===k(id)||v===id),false,`${id}: 仅日期/汇总结论不得永久抑制后续官方变更`);
});

test('构建后本轮节点全部进入final与节点账本，168367维护与168377既有活动保留',async()=>{
  const overrides=await read('overrides');
  const {final,publishedNodes}=await renderBuildBundle({now});
  const expected=expectedEvents(overrides);
  assert.equal(new Set(expected).size,expected.length,'本轮节点ID唯一');
  const flat=Object.values(publishedNodes).flat();
  for(const id of expected){
    assert.ok(final.some(e=>e.id===id),`${id}: 应进入final`);
    assert.ok(flat.some(({event})=>event.id===id),`${id}: 应进入发布节点账本`);
  }
  for(const id of ['168325','168339','168365'])
    assert.equal(final.some(e=>e.id===k(id)||e.id.startsWith(`${k(id)}:`)),false,id);
  assert.equal(final.filter(e=>e.id===k('168340')||e.id.startsWith(`${k('168340')}:`)).length,3,'168340在final仅三条');
  assert.equal(final.filter(e=>e.id===k('168337')||e.id.startsWith(`${k('168337')}:`)).length,2,'168337在final仅纪行两条');
  const maint=final.find(e=>e.id===k('168367'));
  assert.ok(maint,'168367维护事件须保留');validateEvent(maint);
  assert.equal(maint.category,'maintenance');
  assert.equal(maint.start,'2026-12-16T06:00:00+08:00');assert.equal(maint.end,'2026-12-16T11:00:00+08:00');
  const act=final.find(e=>e.id===k('168377'));
  assert.ok(act,'168377既有活动须保留');validateEvent(act);
  assert.equal(act.start,'2026-12-18T10:00:00+08:00');assert.equal(act.end,'2026-12-28T03:59:00+08:00');
  assert.equal(new Set(final.map(e=>e.id)).size,final.length,'final事件ID全局唯一');
});
