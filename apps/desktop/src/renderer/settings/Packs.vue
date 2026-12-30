<template>
  <div class="stack">
    <div class="row"><span class="muted grow">产品包装着一款软件的脚本、资料、问答口径和实施清单，可以整个发给同事。账号密码不在包里。</span><el-button @click="demos?.$el.scrollIntoView?.({ behavior: 'smooth' })">下载演示</el-button><el-button @click="imp">导入</el-button><el-button type="primary" @click="dlg = true">新建</el-button></div>
    <div v-for="p in app.packs" :key="p.id" class="panel">
      <header><b>{{ p.name }}</b><span class="muted small num">{{ p.version }}</span><span v-if="p.vendor" class="muted small">{{ p.vendor }}</span><span class="grow" /><span v-if="p.newer" class="tag pri">有新版 {{ p.newer }} <button class="link" @click="restore(p)">更新</button></span><button v-if="!p.error" class="ghost" @click="open === p.id ? (open = '') : show(p.id)">{{ open === p.id ? '收起' : '设置' }}</button><el-dropdown trigger="click" @command="(c: string) => act(c, p)"><button class="ghost" title="更多"><el-icon><MoreFilled /></el-icon></button><template #dropdown><el-dropdown-menu><el-dropdown-item command="export" :disabled="!!p.error">导出</el-dropdown-item><el-dropdown-item command="folder" :disabled="!!p.error">打开文件夹</el-dropdown-item><el-dropdown-item command="reload">重新读取</el-dropdown-item><el-dropdown-item v-if="p.builtin" command="restore">恢复成自带的版本</el-dropdown-item><el-dropdown-item command="delete" divided>删除</el-dropdown-item></el-dropdown-menu></template></el-dropdown></header>
      <p v-if="p.error" class="panel-body bad selectable">{{ p.error }}</p>
      <template v-else><p class="panel-body sum muted">{{ p.desc }} 共 {{ p.scripts.length }} 个脚本<template v-if="p.checklists.length">，{{ p.checklists.length }} 份实施清单</template>。</p>
        <details v-if="p.issues.length" class="issues"><summary>{{ p.issues.length }} 处要留意</summary><ul><li v-for="(i, k) in p.issues.slice(0, 40)" :key="k" :class="i.level">{{ i.file }}{{ i.at ? `（${i.at}）` : '' }}：{{ i.message }}</li></ul></details>
        <div v-if="open === p.id && m" class="panel-body edit">
          <div class="field"><div class="l"><b>演示环境地址</b><p>只改这台电脑上的，不影响产品包。包里写的是 {{ m.baseUrl }}</p></div><div class="c"><el-input v-model="loc.baseUrl" :placeholder="m.baseUrl" spellcheck="false" @change="saveLocal" /></div></div>
          <div v-if="m.login" class="field"><div class="l"><b>演示账号</b><p>{{ m.login.note || '用来自动登录演示环境，不要填真实业务账号。' }}</p></div><div class="c"><el-input v-model="loc.user" :placeholder="m.login.defaultUser || '账号'" class="half" autocomplete="off" @change="saveLocal" /><el-input v-model="pw" type="password" show-password class="half" autocomplete="new-password" :placeholder="app.secrets[`pack:${p.id}:password`] ? '密码已保存' : '密码'" @change="secret('password', pw).then(() => (pw = ''))" /></div></div>
          <div class="field"><div class="l"><b>重置演示数据</b><p>每场演示前把数据恢复原样。填一条在这台电脑上运行的命令。</p></div><div class="c"><el-input v-model="loc.command" placeholder="比如：powershell -File reset.ps1" spellcheck="false" @change="saveLocal" /><el-input v-model="loc.cwd" placeholder="在哪个文件夹里运行" spellcheck="false" class="grow" @change="saveLocal" /><el-button :disabled="!loc.command && !m.reset" @click="reset(p)">现在重置</el-button></div></div>
          <div class="field"><div class="l"><b>产品的 MCP 接口</b><p>实施清单用它自动核对，只查询、不修改。</p></div><div class="c"><el-input v-model="loc.mcpUrl" :placeholder="m.mcp?.url || 'https://…/mcp'" spellcheck="false" @change="saveLocal" /><el-input v-model="mk" type="password" show-password :placeholder="app.secrets[`pack:${p.id}:mcp`] ? '密钥已保存' : '密钥'" @change="secret('mcp', mk).then(() => (mk = ''))" /></div></div>
          <div class="field"><div class="l"><b>读音</b><p>语音念错的词，写上该怎么念。</p></div><div class="c col"><div v-for="(x, i) in m.pronunciations" :key="i" class="row"><el-input v-model="x.from" placeholder="文字" class="half" />念作<el-input v-model="x.to" placeholder="读法" class="half" /><button class="muted" title="删除" @click="m.pronunciations.splice(i, 1)"><el-icon><Close /></el-icon></button></div><button class="link small" @click="m.pronunciations.push({ from: '', to: '' })">加一个</button></div></div>
          <div class="field"><div class="l"><b>产品术语</b><p>检索和语音识别用，写产品里特有的词。</p></div><div class="c"><el-select v-model="m.terms" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="输入后回车" style="width: 100%" /></div></div>
          <div class="field"><div class="l"><b>演示时允许打开的其他网站</b><p>除了演示环境，其他地址一律不打开。</p></div><div class="c"><el-select v-model="m.hosts" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="比如 docs.example.com" style="width: 100%" /></div></div>
          <div class="row"><span class="grow" /><el-button type="primary" @click="saveM(p.id)">保存产品包</el-button></div>
        </div></template>
    </div>
    <Demos ref="demos" />
    <el-dialog v-model="dlg" title="新建产品包" width="520"><Form v-model="form" :fields="[{ key: 'name', label: '产品名称' }, { key: 'id', label: '编号', placeholder: '小写字母、数字、短横线' }, { key: 'baseUrl', label: '演示地址', placeholder: 'https://demo.example.com' }, { key: 'desc', label: '一句话介绍' }]" /><template #footer><el-button @click="dlg = false">取消</el-button><el-button type="primary" @click="create">创建</el-button></template></el-dialog>
  </div>
</template>
<script setup lang="ts">
import { Close, MoreFilled } from '@element-plus/icons-vue';
import type { PackManifest } from '@smartpresales/core/pack/schema';
import { ElMessageBox } from 'element-plus';
import { reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt } from '../lib/api.ts';
import { app, pickPack, save } from '../lib/state.ts';
import Form from '../parts/Form.vue';
import Demos from './Demos.vue';
type P = Result<'packs'>[number];
const demos = ref<InstanceType<typeof Demos>>();
const props = defineProps<{ arg?: string }>(), open = ref(''), m = ref<PackManifest | null>(null), loc = reactive({ baseUrl: '', user: '', command: '', cwd: '', mcpUrl: '' }), pw = ref(''), mk = ref(''), dlg = ref(false), form = reactive({ name: '', id: '', baseUrl: '', desc: '' });
async function show(id: string) { const d = await attempt(() => api.pack(id)); if (!d) return; m.value = JSON.parse(JSON.stringify(d.manifest)); const l = app.settings.packs[id]; Object.assign(loc, { baseUrl: l?.baseUrl ?? '', user: l?.user ?? '', command: l?.reset?.command ?? '', cwd: l?.reset?.cwd ?? '', mcpUrl: l?.mcpUrl ?? '' }); pw.value = mk.value = ''; open.value = id; }
watch(() => props.arg, (a) => { if (a) void show(a); }, { immediate: true });
const saveLocal = () => attempt(async () => { const u = loc.baseUrl.trim(); if (u && !/^https?:\/\//.test(u)) throw new Error('地址要以 http:// 或 https:// 开头'); await save({ packs: { ...app.settings.packs, [open.value]: { ...app.settings.packs[open.value], baseUrl: u || undefined, user: loc.user.trim() || undefined, mcpUrl: loc.mcpUrl.trim() || undefined, reset: loc.command.trim() ? { command: loc.command.trim(), cwd: loc.cwd.trim() } : undefined } } }); app.packs = await api.packs(); });
const secret = async (k: string, v: string) => { if (!v) return; const r = await attempt(() => api.setSecret(`pack:${open.value}:${k}`, v), '已保存'); if (r) app.secrets = r.secrets; };
async function saveM(id: string) { const x = m.value!; x.pronunciations = x.pronunciations.filter((p) => p.from.trim()); await attempt(() => api.saveManifest(id, x), '已保存'); }
const yes = (t: string, title: string, ok: string) => ElMessageBox.confirm(t, title, { type: 'warning', confirmButtonText: ok }).then(() => true, () => false);
async function restore(p: P) { if (await yes('你在这个产品包里做的修改会被替换，原来的留一份备份。', `恢复 ${p.name}`, '恢复')) await attempt(() => api.restorePack(p.id), '已恢复'); }
async function reset(p: P) { if (await yes(`会把 ${p.name} 演示环境的数据恢复原样，演示中录入的内容会丢失。`, '重置演示数据', '重置')) await attempt(() => api.resetDemo(p.id), '演示数据已重置'); }
async function act(c: string, p: P) { if (c === 'export') await attempt(() => api.exportPack(p.id), (f) => (f ? '已导出' : '')); else if (c === 'folder') await api.openPackDir(p.id); else if (c === 'reload') await attempt(() => api.reloadPacks(), '已重新读取'); else if (c === 'restore') await restore(p); else if (await yes('脚本、资料和问答口径都会删除，不能恢复。', `删除 ${p.name}`, '删除')) await attempt(() => api.removePack(p.id), '已删除'); }
async function imp() { const r = await attempt(() => api.importPack()); if (r) { pickPack(r.id); await attempt(async () => {}, `${r.replaced ? '已更新' : '已导入'}“${r.name}”`); } }
async function create() { const ok = await attempt(async () => { await api.createPack({ ...form }); return true; }, '已创建，可以去录第一个脚本了'); if (ok) { pickPack(form.id); dlg.value = false; } }
</script>
<style scoped>.stack { align-content: start; } .sum { padding-bottom: 12px; } .bad, .error { color: var(--sp-bad-ink); white-space: pre-wrap; } .warning { color: var(--sp-warn-ink); } .issues { padding: 0 16px 14px; font-size: 13px; } .issues summary { cursor: pointer; } .edit { border-top: 1px solid var(--sp-hairline); padding-top: 0; } .half { width: 190px; } .col { display: grid !important; justify-items: start; }</style>
