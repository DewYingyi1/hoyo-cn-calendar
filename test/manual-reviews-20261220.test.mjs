import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {renderBuildBundle} from '../scripts/build.mjs';
import {validateEvent,calendarNodes} from '../lib/calendar.mjs';
import {approveImageEvidence,createImageEvidenceChecker,isOfficialImageURL} from '../lib/image-evidence.mjs';
import {confirmedImages} from '../lib/review.mjs';

// 2026-12-20 本轮单帖审核契约：starrail:website:168423（4.8版本「无名勋礼」更新）。
// 官网正文拆分恰两条 overrides 事件 :rewards 与 :purchase，开始不猜（不造00:00、不推算开服），
// 不生成父事件、不永久抑制；购买截止为绝对时刻，startText 省略。
// 只约束本轮证据与既定节点范围；若未来出现 pending 允许 digest 等变化而不锁死，审核历史按
// reviewedDigest 定位；不断言全局待审数、来源状态或全局事件/UID总数。
const read=async n=>JSON.parse(await fs.readFile(new URL(`../data/${n}.json`,import.meta.url),'utf8'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const sameBytes=(a,b)=>JSON.stringify(Object.entries(a??{}).sort())===JSON.stringify(Object.entries(b??{}).sort());
const k='starrail:website:168423';
const now='2026-12-20T00:00:00.000Z';
const rewardsEnd='2027-02-01T03:59:00+08:00';
const purchaseEnd='2027-02-01T02:59:00+08:00';
const rewardsStartText='2026/12/23 4.8版本更新后';
const rewardsTitle='4.8版本无名勋礼：任务与奖励截止';
const purchaseTitle='4.8版本无名勋礼：付费计划购买截止';
const jpegSha='f63717ae64c22430ef77691ac11d45f6895d87d606d55025dce0bab2d04f892e';
const auditOf=(audit,digest)=>audit.filter(a=>a.game==='starrail'&&a.source==='website'&&a.postId==='168423'&&a.digest===digest);
const nodesOf=overrides=>[`${k}:rewards`,`${k}:purchase`].filter(id=>
  overrides.events.some(e=>e.id===id)).sort();

test('168423恰有:rewards与:purchase两条事件，开始不猜、购买startText省略，calendarNodes各1条且相差1小时',async()=>{
  const overrides=await read('overrides'),posts=await read('posts');
  const evs=overrides.events.filter(e=>e.id===k||e.id.startsWith(`${k}:`));
  assert.equal(evs.length,2,'168423仅:rewards与:purchase两条，不造父节点');
  const rewards=evs.find(e=>e.id===`${k}:rewards`),purchase=evs.find(e=>e.id===`${k}:purchase`);
  assert.ok(rewards,`${k}:rewards 须真实存在`);assert.ok(purchase,`${k}:purchase 须真实存在`);
  for(const e of evs){
    validateEvent(e);
    assert.equal(e.game,'starrail',e.id);assert.equal(e.category,'event',e.id);
    assert.equal(e.start,null,`${e.id}: 「版本更新后」不得猜成时刻，也不得造00:00`);
    assert.equal(e.url,'https://sr.mihoyo.com/news/168423',e.id);
    assert.equal(e.url,posts[k].url,e.id);
  }
  assert.equal(rewards.title,rewardsTitle,'rewards 标题须与官网拆分语义一致');
  assert.equal(rewards.startText,rewardsStartText,'rewards 开始仅保留官方原文，不推算开服');
  assert.equal(rewards.end,rewardsEnd,'rewards 截止2027/02/01 03:59');
  assert.equal(rewards.endText,'2027/02/01 03:59','rewards endText');
  assert.equal(purchase.startText,undefined,'购买截止是绝对时刻，startText须省略');
  assert.equal(purchase.title,purchaseTitle,'purchase 标题须与官网拆分语义一致');
  assert.equal(purchase.end,purchaseEnd,'purchase 截止2027/02/01 02:59');
  assert.equal(purchase.endText,'2027/02/01 02:59','purchase endText');
  assert.equal(Date.parse(rewards.end)-Date.parse(purchase.end),3600000,'奖励截止恰比购买截止晚1小时，分开不合并');
  for(const e of evs){
    const nodes=calendarNodes(e);
    assert.equal(nodes.length,1,`${e.id}: start=null应只产出截止1条节点`);
    assert.equal(nodes[0].suffix,'end',e.id);
    assert.equal(nodes[0].start,e.end,e.id);
    assert.equal(nodes[0].end,undefined,e.id);
  }
  assert.equal((overrides.suppressPostIds??[]).map(String).includes(k)|| (overrides.suppressPostIds??[]).map(String).includes('168423'),
    false,'168423不得永久抑制后续官方变更');
});

test('168423人工基线完整绑定当前digest，唯一audit含顺序evidenceUrls/imagesHash/逐图imageBytes且calendarEventIds恰两条',async()=>{
  const posts=await read('posts'),audit=await read('audit'),confirmations=await read('confirmations'),overrides=await read('overrides');
  const p=posts[k];assert.ok(p,k);
  assert.equal(p.imageEvidenceRequired,true,'本轮应绑定图片证据基线');
  assert.match(String(p.reviewedDigest),/^[a-f0-9]{64}$/,'缺当前人工确认digest');
  assert.equal(confirmations[k],p.reviewedDigest,'confirmations须与reviewedDigest一致');
  assert.equal(p.confirmedImagesDigest,p.reviewedDigest,k);
  assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest,k);
  assert.equal(sha(JSON.stringify(Object.keys(p.confirmedImageBytes))),p.confirmedImagesHash,'基线图片列表SHA绑定');
  const urls=Object.keys(p.confirmedImageBytes);
  assert.equal(urls.length,1,'官网唯一题图');
  assert.ok(isOfficialImageURL(urls[0]),'题图须在官方域名白名单内');
  assert.ok(/\.jpe?g(?:\?|$)/.test(urls[0]),'题图应为jpeg');
  assert.equal(p.confirmedImageBytes[urls[0]],jpegSha,'题图字节SHA须与人工核对结果一致');
  if(!p.imageEvidencePending){
    assert.equal(p.digest,p.reviewedDigest,'批准后观察应回到当前基线');
    assert.equal(p.imagesHash,p.confirmedImagesHash,k);
    assert.notEqual(p.imageEvidenceManualReview,true,k);
  }else assert.ok(p.digest!==p.reviewedDigest||p.imageEvidenceManualReview===true||p.imageEvidenceError,'待审须保留差异、人工锁或失败原因');
  const records=auditOf(audit,p.reviewedDigest);
  assert.equal(records.length,1,'当前digest审核必须唯一（历史可保留，不得重复同digest）');
  const a=records[0];
  assert.match(String(a.decision),/^(?:re)?confirmed/,'审核结论应为人工确认类');
  assert.equal(a.imagesHash,p.confirmedImagesHash,k);
  assert.ok(sameBytes(a.imageBytes,p.confirmedImageBytes),'审核imageBytes须与当前基线一致');
  assert.deepEqual(a.evidenceUrls,[p.url,...Object.keys(a.imageBytes)],'evidenceUrls须帖URL在前并按图片键保序');
  assert.equal(new Set(a.evidenceUrls).size,a.evidenceUrls.length,k);
  assert.ok(Object.values(a.imageBytes).every(h=>/^[a-f0-9]{64}$/.test(h)),'每图须为SHA-256字节摘要');
  assert.ok(Object.values(a.imageBytes).every(h=>h===jpegSha),'唯一题图SHA须与人工核对一致');
  assert.equal(sha(JSON.stringify(Object.keys(a.imageBytes))),a.imagesHash,k);
  assert.deepEqual([...new Set(a.calendarEventIds)].sort(),nodesOf(overrides),'calendarEventIds须恰等于本轮两条事件节点');
});

test('168423合成字节夹具分别隔离仅正文、仅图片列表、仅字节变化并检查人工锁，显式批准后稳定通过',async()=>{
  const posts=await read('posts');
  const p=posts[k];
  assert.ok(p&&/^[a-f0-9]{64}$/.test(String(p.reviewedDigest)),'当前基线尚未人工确认');
  assert.equal(p.confirmedImageBytesDigest,p.reviewedDigest,k);
  const urls=Object.keys(p.confirmedImageBytes);
  assert.ok(urls.length,'无已绑定图片列表，夹具无法隔离');
  const stable=Object.fromEntries(urls.map(u=>[u,sha(`stable ${k} ${u}`)]));
  const baseline=approveImageEvidence({...p,digest:p.reviewedDigest,imagesHash:p.confirmedImagesHash,
    observedImageBytes:stable,observedImageBytesDigest:p.reviewedDigest,imageEvidenceError:null},p.reviewedDigest);
  for(const mode of ['stable','body','list','bytes']){
    const images=mode==='list'?[...urls,`https://fastcdn.mihoyo.com/fixture-${'168423'}.png`]:urls;
    const digest=mode==='body'?sha(`future body 168423`):baseline.reviewedDigest;
    const request=async u=>new Response(`${mode==='bytes'?'changed':'stable'} ${k} ${u}`,{headers:{'content-type':'image/jpeg'}});
    const result=await createImageEvidenceChecker({request,attempts:1})({images},baseline,{expectedDigest:baseline.reviewedDigest,digest,now});
    assert.equal(result.needsReview,mode!=='stable',`${k}:${mode}: needsReview`);
    assert.equal(confirmedImages(baseline,baseline.reviewedDigest,sha(JSON.stringify(images))).changed,mode==='list',`${k}:${mode}: 列表哈希对照`);
    if(mode==='stable'){
      assert.equal(result.fields.imageEvidencePending,false,k);
      assert.equal(result.fields.imageEvidenceManualReview,false,k);
      assert.deepEqual(result.fields.observedImageBytes,stable,'stable: 观察字节须与夹具一致');
      continue;
    }
    assert.equal(result.fields.imageEvidenceManualReview,true,`${k}:${mode}: 应落人工锁`);
    assert.equal(result.fields.imageEvidencePending,true,`${k}:${mode}`);
    if(mode==='body'){assert.equal(result.baselineMissing,true,k);assert.equal(result.bytesChanged,false,k);assert.equal(result.listChanged,false,k);}
    if(mode==='list'){assert.equal(result.listChanged,true,k);for(const u of urls)assert.equal(result.fields.observedImageBytes[u],stable[u],k);}
    if(mode==='bytes'){assert.equal(result.bytesChanged,true,k);assert.equal(result.listChanged,false,k);assert.equal(result.baselineMissing,false,k);}
    const changed={...baseline,...result.fields,digest,imagesHash:sha(JSON.stringify(images))};
    const later=await createImageEvidenceChecker({attempts:1,request:async()=>{throw new TypeError('synthetic network failure');}})({images},changed,{expectedDigest:baseline.reviewedDigest,digest,now});
    assert.equal(later.fields.imageEvidenceManualReview,true,`${k}:${mode}: 后续网络故障不得清除人工锁`);
    assert.equal(later.needsReview,true,`${k}:${mode}`);
    const approved=approveImageEvidence(changed,digest);
    assert.equal(approved.imageEvidencePending,false,`${k}:${mode}`);
    assert.equal(approved.imageEvidenceManualReview,false,`${k}:${mode}`);
    assert.equal(approved.confirmedImagesDigest,digest,`${k}:${mode}`);
    assert.equal(approved.confirmedImageBytesDigest,digest,`${k}:${mode}`);
    const after=await createImageEvidenceChecker({request,attempts:1})({images},approved,{expectedDigest:digest,digest,now});
    assert.equal(after.needsReview,false,`${k}:${mode}: 显式批准后应稳定通过`);
  }
});

test('构建后168423两事件进入final与nodes/timeline发布节点账本，无父节点且旧167274两事件保留',async()=>{
  const {final,publishedNodes}=await renderBuildBundle({now});
  const expected=[`${k}:rewards`,`${k}:purchase`];
  for(const id of expected){
    assert.ok(final.some(e=>e.id===id),`${id}: 应进入final`);
    for(const mode of ['nodes','timeline'])
      assert.ok(publishedNodes[mode].some(({event})=>event.id===id),`${id}: 应进入${mode}发布节点账本`);
  }
  assert.equal(final.some(e=>e.id===k),false,'168423不得出现父节点');
  assert.equal(final.filter(e=>e.id===k||e.id.startsWith(`${k}:`)).length,2,'168423在final仅两条');
  const oldExpected=[`starrail:website:167274:rewards`,`starrail:website:167274:purchase`];
  for(const id of oldExpected){
    assert.ok(final.some(e=>e.id===id),`${id}: 旧无名勋礼事件须保留`);
    for(const mode of ['nodes','timeline'])
      assert.ok(publishedNodes[mode].some(({event})=>event.id===id),`${id}: 旧事件须仍在${mode}账本`);
  }
  assert.equal(final.filter(e=>e.id==='starrail:website:167274'||e.id.startsWith('starrail:website:167274:')).length,2,'167274在final仅旧两条');
  const rewards=final.find(e=>e.id===`${k}:rewards`);
  assert.ok(rewards);assert.equal(rewards.end,rewardsEnd,'final中rewards截止须与契约一致');
  const purchase=final.find(e=>e.id===`${k}:purchase`);
  assert.ok(purchase);assert.equal(purchase.end,purchaseEnd,'final中purchase截止须与契约一致');
  assert.equal(new Set(final.map(e=>e.id)).size,final.length,'final事件ID全局唯一');
});
