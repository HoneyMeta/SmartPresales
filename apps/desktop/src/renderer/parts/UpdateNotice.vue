<template>
  <!-- Only there when there is something to do. -->
  <div v-if="shown" class="update" role="status">
    <template v-if="u.phase === 'available'"><span class="grow">有新版本 {{ u.version }}</span><button class="link" @click="open = true">看看</button></template>
    <template v-else-if="u.phase === 'downloading'"><span class="grow">正在下载 {{ u.version }}</span><span class="num">{{ percent }}%</span></template>
    <template v-else><span class="grow">{{ u.version }} 已下载</span><button class="link" @click="open = true">安装</button></template>
    <i v-if="u.phase === 'downloading'" class="line" :style="{ width: percent + '%' }" />
  </div>
  <el-dialog v-model="open" :title="`新版本 ${u.version}`" width="520" append-to-body>
    <UpdateBody />
  </el-dialog>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { app } from '../lib/state.ts';
import UpdateBody from './UpdateBody.vue';
const open = ref(false), u = computed(() => app.update), shown = computed(() => ['available', 'downloading', 'ready'].includes(u.value.phase));
const percent = computed(() => (u.value.bytes ? Math.min(100, Math.floor((u.value.done / u.value.bytes) * 100)) : 0));
</script>
<style scoped>
.update { position: relative; display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 6px 10px; border-radius: 6px; font-size: 13px; background: color-mix(in srgb, currentColor 9%, transparent); overflow: hidden; }
.grow { flex: 1; min-width: 0; } .num { font-variant-numeric: tabular-nums; } .link { color: inherit; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.line { position: absolute; left: 0; bottom: 0; height: 2px; background: currentColor; transition: width .3s; }
</style>
