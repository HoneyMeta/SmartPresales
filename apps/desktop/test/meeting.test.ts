import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Runtime } from '../src/main/runtime.ts';
import type { TeamView } from '../src/shared/events.ts';
import { asMarkdown, followUps, lastCustomer, type Advice, meetingPrompt, forModel, type MeetingOptions, type Utterance } from '../src/shared/meeting.ts';
import { staffScope } from '../src/main/meeting-store.ts';
import { MeetingDesk } from '../src/main/meeting.ts';
import { SpeechSegments } from '../src/renderer/lib/utterance.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });
const staff = (role = 'member', id = 'staff') => ({
  url: 'https://team.test', phase:'in', user: { id, role, mfaBound:true },
} as TeamView);
const prefs = { page:false,context:false };
const opts: MeetingOptions = { consent:true, title:'销售会议', mode:'text', mic:false,system:false,transcribe:false, micRole:'presenter', systemRole:'customer',sourceId:'' };
const question = { ...prefs, question:'如何处理？' };
const clause = (text:string, role:Utterance['role']='customer') => ({text,role,speaker:''});
function fixture() {
  const root = mkdtempSync(join(tmpdir(),'sp-meeting-')); dirs.push(root);
  const view = staff();
  const page = vi.fn(async () => ({ title:'当前页面 · 仓库', text:'左侧导航「原料」' }));
  const chat = vi.fn(async (_data:unknown) => ({ text:'仅供参考' }));
  const transcribe = vi.fn(async () => '  怎么查批次？ ');
  const selected = {customerId:'food',siteId:'a',browseOnly:false};
  const impl = { selected, productOf:()=>undefined, team:{view:()=>view}, emit:vi.fn(), store:{clean:(x:string)=>x},
    currentPage:page, answerModel:()=>({id:'team/answer',chat}), codes:{look:async()=>({state:'off',hits:[]})}, voices:{localRecognition:async()=>({transcribe})} };
  return { desk:new MeetingDesk(impl as unknown as Runtime,root), view, selected, chat, page, transcribe, emit:impl.emit };
}
describe('staff meetings', () => {
  it('denies customers, anonymous, stale and partially authenticated sessions', () => {
    expect(staffScope(staff('admin'))).toHaveLength(64);
    for(const v of [staff('customer'),staff('unknown'),{...staff(),user:null},{...staff(),phase:'out'},{...staff(),phase:'offline'},{...staff(),phase:'password'},{...staff(),user:{...staff().user,mfaBound:false}}]) {
      expect(()=>staffScope(v as TeamView)).toThrow(/仅对/);
    }
  });
  it('separates recordings by account, server and customer site and validates record IDs', async () => {
    const {desk,selected,view}=fixture();
    const {id}=await desk.start(opts,prefs);
    desk.add(id,clause('内部需求'));
    await desk.finish(id);
    expect(desk.store().list()[0]?.lines).toBe(1);
    for(const invalid of ['../file',id+'/..',id+'.json','*','']) expect(()=>desk.view(invalid)).toThrow(/编号/);
    for (const [target,k] of [[view.user!,'id'],[view,'url'],[selected,'customerId'],[selected,'siteId']] as const) {
      const item=target as unknown as Record<string,string>, old=item[k]!;
      item[k]='changed';
      expect(desk.store().list()).toEqual([]);
      expect(()=>desk.view(id)).toThrow();
      expect(()=>desk.delete(id)).toThrow();
      item[k]=old;
    }
    expect(desk.view(id).turns[0]?.text).toBe('内部需求');
    desk.delete(id);expect(desk.store().list()).toEqual([]);
  });
  it('requires consent, permits one display capture and blocks dedicated sites', async () => {
    const {desk,selected}=fixture();
    await expect(desk.start({...opts,consent:false},prefs)).rejects.toThrow(/同意/);
    await expect(desk.start({...opts,mic:true},prefs)).rejects.toThrow(/无需/);
    await expect(desk.start({...opts,mode:'audio'},prefs)).rejects.toThrow(/音源/);
    const video = {...opts,mode:'video' as const,sourceId:'window:12:0'};
    selected.browseOnly=true;
    await expect(desk.start(video,prefs)).rejects.toThrow(/窗口/);
    selected.browseOnly=false;
    const {id}=await desk.start(video,prefs);
    expect(desk.claimCapture()?.screen).toBe(video.sourceId);
    expect(desk.claimCapture()).toBeNull();
    await expect(desk.start(opts,prefs)).rejects.toThrow(/先结束/);
    await desk.finish(id,true);
    expect(desk.store().list()).toHaveLength(0);
  });
  it('orders WebM chunks, refuses invalid headers, preserves interrupted recordings', async () => {
    const {desk}=fixture();
    const audio = {...opts,mode:'audio' as const,mic:true};
    const bad=await desk.start(audio,prefs);
    await expect(desk.part(bad.id,Uint8Array.of(1))).rejects.toThrow(/文件头/);
    await desk.finish(bad.id,true);
    const {id}=await desk.start(audio,prefs);
    const header=[26,69,223,163];
    await Promise.all([desk.part(id,Uint8Array.from(header)),desk.part(id,Uint8Array.of(1,2)),desk.part(id,Uint8Array.of(3))]);
    const saved=await desk.finish(id);
    expect(saved.mediaBytes).toBe(7);
    expect([...readFileSync(desk.store().media(id))]).toEqual([...header,1,2,3]);
    await expect(desk.part(id,Uint8Array.of(4))).rejects.toThrow();
  });
  it('assigns speech by channel, supports correction and ignores short acknowledgements', async () => {
    const {desk,transcribe}=fixture();
    const {id}=await desk.start({...opts,mic:true,system:true,transcribe:true},prefs);
    const wav=new Uint8Array(3000);wav.set([82,73,70,70]);
    const presenter=await desk.speech(id,'mic',0,wav);
    const buyer=await desk.speech(id,'system',0,wav);
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(presenter?.role).toBe('presenter'); expect(buyer?.role).toBe('customer');
    desk.add(id,clause('后面再说','colleague'));desk.add(id,clause('谢谢！'));
    expect(lastCustomer(desk.view(id).turns)?.id).toBe(buyer!.id);
    const record=desk.correct(id,buyer!.id,{...clause('查原料','colleague'),speaker:'同事甲'});
    expect(lastCustomer(record.turns)).toBeUndefined();
    await expect(desk.answer(id,{...prefs,quick:true})).rejects.toThrow(/客户发言/);
    expect(desk.status()?.issue).toMatch(/客户发言/);
    desk.correct(id,presenter!.id,null);
    const saved=await desk.finish(id);
    expect(asMarkdown(saved)).toContain('我方同事 · 同事甲');
    expect(asMarkdown(saved)).not.toContain('怎么查批次');
  });
  it('uses operator preferences and only the intended customer turn, bounded and redacted', async () => {
    const {desk,chat,page}=fixture();
    const {id}=await desk.start(opts,prefs);
    desk.add(id,clause('首句标记。密码是不要发送。电话 13900001234','presenter'));
    desk.add(id,clause('左侧原料是什么？'));
    desk.add(id,clause('后续内部内容','presenter'));
    const ask={context:true,page:true,quick:true};
    const alone=await desk.answer(id,ask);
    expect(alone.question).toBe('左侧原料是什么？');
    expect(alone.used).toBe(0);expect(page).not.toHaveBeenCalled();
    expect(JSON.stringify(chat.mock.calls[0])).not.toMatch(/标记|后续内部内容/);
    desk.setPrefs(id,{context:true,page:true});
    const result=await desk.answer(id,ask);
    expect(result.used).toBe(2);
    expect(page).toHaveBeenCalledOnce();
    expect(result.page).toMatch(/仓库/);
    expect(JSON.stringify(chat.mock.calls[1])).toMatch(/首句标记/);
    expect(JSON.stringify(chat.mock.calls[1])).not.toMatch(/后续内部内容|不要发送|13900001234/);
    await desk.finish(id);
    const summary=await desk.answer(id,{...prefs,summary:true});
    expect(summary.used).toBe(3); expect(page).toHaveBeenCalledOnce();
    expect(desk.view(id).advice).toHaveLength(3);
  });
  it('dismisses only the requested meeting reply and drops cancelled data even if a provider ignores abort', async () => {
    const {desk,chat}=fixture();
    const {id}=await desk.start(opts,{context:true,page:false});
    desk.add(id,clause('能往回查吗'));
    const stop = new AbortController();
    let release!:()=>void;
    chat.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({text:'不应展示'})}));
    const old = desk.answer(id,question,stop.signal);
    await vi.waitFor(()=>expect(release).toBeTypeOf('function'));
    stop.abort();
    expect(desk.status()?.busy).toBe(false);
    const ok = await desk.answer(id,question);
    release();
    await expect(old).rejects.toThrow(/取消/);
    expect(desk.status()?.result).toBe(ok);
    expect(desk.view(id).advice).toHaveLength(1);
    desk.dismiss({...ok});
    expect(desk.status()?.result).toBe(ok);
    desk.dismiss(ok);
    expect(desk.status()?.result).toBeNull();
    expect(desk.view(id).advice).toHaveLength(1);
    await desk.finish(id);
  });

  it('rejects a late answer after changing scope or opting out', async () => {
    const {desk,selected,chat}=fixture();
    const {id}=await desk.start(opts,{context:true,page:false});
    desk.add(id,clause('内部内容'));
    for (const action of ['optout','switch']) {
      let release!:()=>void;
      chat.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({text:'late'})}));
      const work=desk.answer(id,question);
      await vi.waitFor(()=>expect(release).toBeTypeOf('function'));
      if(action==='switch')selected.customerId='other'; else desk.setPrefs(id,prefs);
      release();await expect(work).rejects.toThrow(/取消/);
      selected.customerId='food';
      expect(desk.view(id).advice).toHaveLength(0);
    }
    await desk.finish(id);
  });
  it('trims long history, omits speaker names and masks credentials before the model call', () => {
    const turns=Array.from({length:40},(_,i)=>({id:String(i),channel:'manual' as const,at:i*1000,...clause('记录'+i),speaker:'私人姓名'}));
    const r=meetingPrompt(turns,{...question,context:true});
    expect(r.prior).toHaveLength(16);
    expect(r.prior.join()).not.toContain('私人姓名');
    expect(r.prior[0]).toContain('记录24');
    expect(forModel('http://example.test/k/123 a@example.test 13912349876 令牌=abc123')).not.toMatch(/example|1391|abc123|\/k\//);
    const long=turns.map(t=>({...t,text:'长'.repeat(600)}));
    expect(meetingPrompt(long,{...prefs,summary:true}).partial).toBe(true);
  });
});
describe('local speech segmentation',()=>{
  it('discards room tone, closes on pauses and bounds a long sentence',()=>{
    const emit=vi.fn(),segments=new SpeechSegments(emit);
    const quiet=new Float32Array(1024), voice=new Float32Array(1024).fill(.15);
    const feed=(block:Float32Array,n:number)=>{for(let i=0;i<n;i++)segments.accept(block,i*64)};
    feed(quiet,24);segments.flush();expect(emit).not.toHaveBeenCalled();
    feed(voice,7);feed(quiet,12);expect(emit).toHaveBeenCalledOnce();
    feed(voice,162);segments.flush();
    expect(emit).toHaveBeenCalledTimes(3);
    expect(emit.mock.calls.every(([samples])=>samples.length<=145024)).toBe(true);
    expect(emit.mock.calls.map(c=>c[2])).toEqual([false,true,false]);
  });
  it('learns a noisy room, also when the noise is there from the start, and still hears where a sentence ends',()=>{
    for(const level of [.012,.03]){
      const emit=vi.fn(),segments=new SpeechSegments(emit);let at=0,seed=1;
      const rnd=()=>{seed=seed*16807%2147483647;return seed/2147483647-.5};
      // a sentence: syllables of 200 ms with gaps between them
      const feed=(ms:number,voice=0)=>{for(let t=0;t<ms;t+=64,at+=64)segments.accept(Float32Array.from({length:1024},()=>rnd()*3.46*level+(t%256<192?voice*rnd()*3.46:0)),at)};
      feed(6000);emit.mockClear();
      for(let i=0;i<3;i++){feed(2500,.15);feed(1500)}
      expect(emit,String(level)).toHaveBeenCalledTimes(3);expect(emit.mock.calls.map(c=>c[2])).toEqual([false,false,false]);
      expect(emit.mock.calls.every(([s])=>s.length>2300*16&&s.length<3700*16)).toBe(true);
    }
  });
  it('tells when somebody begins to speak, once for every piece and not for a click',()=>{
    const voice=vi.fn(),segments=new SpeechSegments(()=>{},voice);
    const quiet=new Float32Array(1024), loud=new Float32Array(1024).fill(.15);
    const feed=(block:Float32Array,n:number)=>{for(let i=0;i<n;i++)segments.accept(block,i*64)};
    feed(quiet,8);feed(loud,1);feed(quiet,12);expect(voice).not.toHaveBeenCalled();
    feed(loud,10);expect(voice).toHaveBeenCalledOnce();
    feed(quiet,12);feed(loud,4);expect(voice).toHaveBeenCalledTimes(2);
  });
});

describe('after the visit', () => {
  const a = (question: string, o: Partial<Advice>): Advice => ({ question, text: '…', at: 1000, sources: [], used: 0, engine: 'local', kind: 'answer', ...o });
  const advice = [
    a('多少钱', { basis: 'sensitive', at: 9000 }), a('委外怎么管', { basis: 'fixed', sources: ['委外说明'] }), a('能接我们的老设备吗', { basis: 'model', at: 3000, page: '设备台账', sources: ['设备台账'] }),
    a('批次怎么追', { basis: 'model' }), a('批次怎么追', { basis: 'model', at: 5000, sources: ['批次追溯'] }), a('', { kind: 'summary', basis: 'model' }),
  ];
  it('lists what is still open: prices, and what no document answered', () => {
    expect(followUps({ advice }).map((x) => x.question)).toEqual(['能接我们的老设备吗', '多少钱']);
    expect(followUps({ advice })[1]!.why).toContain('商务');
  });
  it('keeps the list out of what the customer gets', () => {
    const m = { id: 'x', title: '拜访', started: 0, ended: 1, duration: 1, mode: 'text' as const, mediaBytes: 0, turns: [], advice };
    expect(asMarkdown(m, true)).toMatch(/会后跟进[\s\S]*能接我们的老设备吗（资料里没有依据/); expect(asMarkdown(m)).not.toMatch(/跟进|老设备|多少钱/);
  });
});
