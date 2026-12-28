<template>
  <el-dialog v-model="open" title="配置中转站" width="540px" top="8vh" append-to-body
    :show-close="!busy" :close-on-click-modal="false" :close-on-press-escape="!busy" @closed="reset">
    <p class="intro">支持兼容 OpenAI 的对话接口。测试时只发送一句简短问候。</p>
    <el-form label-position="top" :disabled="!!busy" @submit.prevent>
      <el-form-item label="中转站名称">
        <el-input v-model="form.name" placeholder="例如公司中转站" maxlength="60" />
      </el-form-item>
      <el-form-item label="接口地址">
        <el-input v-model="form.baseUrl" placeholder="https://example.com/v1" spellcheck="false" autocomplete="off" />
        <span class="note">只填域名时会自动补上 /v1。换地址需要重新填写密钥。</span>
      </el-form-item>
      <el-form-item label="API Key">
        <el-input v-model="form.key" type="password" autocomplete="new-password" :placeholder="existing ? '已加密保存，留空沿用当前密钥' : '粘贴中转站的 API Key'" />
      </el-form-item>
      <el-form-item label="实时问答模型">
        <div class="picker">
          <el-select v-model="form.model" filterable allow-create default-first-option :reserve-keyword="false" placeholder="选择或输入模型名后按回车">
            <el-option v-for="id in options" :key="id" :label="id" :value="id" />
          </el-select>
          <el-button :loading="busy === 'list'" @click="list">拉取模型</el-button>
        </div>
        <span class="note">{{ listNote || '拉取可用模型，也可以直接输入模型名并按回车。' }}</span>
      </el-form-item>
    </el-form>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <div v-else class="privacy">密钥按本机账号加密保存。问题和相关资料会发往中转站，请勿输入机密。</div>
    <template #footer>
      <el-button :disabled="!!busy" @click="open = false">取消</el-button>
      <el-button type="primary" :disabled="!!busy || !form.model.trim()" :loading="busy === 'test'" @click="connect">测试并用于实时问答</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import { normalizeBaseUrl } from '@smartpresales/core/llm/client';
import { api } from '../lib/api.ts';
import { app } from '../lib/state.ts';

const emit = defineEmits<{ saved: [id: string] }>();
const open = ref(false), busy = ref(''), error = ref(''), listNote = ref(''), options = ref<string[]>([]);
const form = reactive({ baseUrl: '', key: '', model: '', name: '' });
const existing = computed(() => {
  const p = app.settings.providers.find(x => x.id.startsWith('relay-') && x.baseUrl === normalizeBaseUrl(form.baseUrl));
  return !!p && !!app.secrets['provider:' + p.id]?.length;
});
watch(() => [form.baseUrl, form.key], () => { options.value = []; error.value = ''; listNote.value = ''; }, { flush: 'sync' });
function reset() { form.key = ''; error.value = ''; listNote.value = ''; options.value = []; }
function show(id = app.settings.use.answer?.provider) {
  reset();
  const p = app.settings.providers.find(x => x.id === id && x.id.startsWith('relay-'));
  form.baseUrl = p?.baseUrl ?? 'https://vip.auto-code.net/v1';
  form.name = p?.name ?? 'Auto-Code 中转站';
  form.model = p ? (app.settings.use.answer?.provider === p.id ? app.settings.use.answer.model : p.models[0]?.id ?? '') : 'deepseek-flash';
  options.value = p?.models.filter(x => x.kind === 'chat').map(x => x.id) ?? ['deepseek-flash'];
  open.value = true;
}
defineExpose({ show });
async function list() {
  if (busy.value) return;
  busy.value = 'list'; error.value = ''; listNote.value = '';
  try {
    options.value = await api.listRelayModels(form);
    if (!options.value.includes(form.model)) form.model = '';
    listNote.value = '找到 ' + options.value.length + ' 个对话模型，请选择一个测试。';
  } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = ''; }
}
async function connect() {
  if (busy.value) return;
  busy.value = 'test'; error.value = '';
  try {
    const r = await api.connectRelay(form);
    form.key = ''; app.settings = r.settings; app.secrets = r.secrets;
    emit('saved', r.id); open.value = false;
    ElMessage.success('已启用 ' + form.model + '，测试首字约 ' + (r.firstTokenMs / 1000).toFixed(1) + ' 秒');
  } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = ''; }
}
</script>

<style scoped>
.intro { margin: 0 0 16px; color: var(--sp-text-2); line-height: 1.65; }
.picker { display: flex; width: 100%; gap: 10px; }
.note, .privacy { font-size: 12.5px; line-height: 1.55; color: var(--sp-text-3); }
.note { margin-top: 5px; }
.privacy { padding: 10px 12px; border-radius: 8px; background: var(--sp-surface-2); }
</style>
