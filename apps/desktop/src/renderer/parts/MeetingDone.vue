<template>
  <!-- Said once after a meeting. The screen may still be shared, so it does not tell which customer it was or what was said. -->
  <div v-if="last" class="done" role="status">
    <el-icon :size="20"><component :is="last.cut ? WarningFilled : CircleCheckFilled" /></el-icon>
    <span class="grow"><b>{{ last.cut ? '上次会议没有正常结束，中断前的内容都在' : '会议已保存' }}</b><small>{{ last.duration ? timeCode(last.duration) + ' · ' : '' }}{{ last.lines }} 条发言 · 只存在这台电脑{{ live ? '。讲解结束后可以打开' : '' }}</small></span>
    <button v-if="!live" class="see" @click="see">{{ nav.sharing ? '已停止共享，看这次的记录' : '看这次的记录' }}</button>
    <button class="later" @click="looked(last.id)">以后再看</button>
  </div>
</template>
<script setup lang="ts">
import { CircleCheckFilled, WarningFilled } from '@element-plus/icons-vue';
import { computed } from 'vue';
import { timeCode } from '../../shared/meeting.ts';
import { looked, room } from '../lib/meeting-room.ts';
import { go, live, nav } from '../lib/state.ts';

const last = computed(() => room.last);
function see() { const id = last.value!.id; nav.sharing = false; go('meeting'); room.open = id; looked(id); }
</script>
<style scoped>
.done { display:flex; align-items:center; gap:13px; margin:0 28px 14px; padding:11px 16px; border:1px solid #bfe0d6; border-radius:var(--sp-r-lg); background:#f0faf6; }
.done > .el-icon { color:var(--sp-ok); flex:none; }
b { display:block; font-weight:600; } small { display:block; font-size:12.5px; color:var(--sp-text-3); }
button { flex:none; border-radius:8px; padding:7px 14px; font-size:13px; }
.see { background:var(--sp-primary); color:#fff; font-weight:600; } .later { color:var(--sp-text-2); } .later:hover { background:#dff1ea; }
</style>
