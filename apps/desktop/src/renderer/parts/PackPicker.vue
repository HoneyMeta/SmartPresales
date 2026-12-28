<template>
  <el-select v-if="usablePacks.length" :model-value="currentPack?.id" class="picker" :disabled="live" aria-label="产品" @update:model-value="choose">
    <template #prefix><el-icon><Box /></el-icon></template>
    <el-option v-for="p in usablePacks" :key="p.id" :value="p.id" :label="p.name" />
    <el-option value="+" label="管理产品包…" />
  </el-select>
</template>
<script setup lang="ts">
import { Box } from '@element-plus/icons-vue';
import { currentPack, go, live, pickPack, usablePacks } from '../lib/state.ts';
const choose = (v: string) => { if (v === '+') go('settings', 'packs'); else pickPack(v); };
</script>
<style scoped>.picker { width: 220px; }</style>
