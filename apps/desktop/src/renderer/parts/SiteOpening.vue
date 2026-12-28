<template>
  <p class="connection" role="status">
    {{ login ? '正在打开演示窗口并自动登录' : '正在打开演示窗口' }}<span aria-hidden="true"> · {{ seconds }} 秒</span>
    <span v-if="seconds >= 8">　等待站点响应，请保留浏览器窗口</span>
  </p>
</template>
<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
defineProps<{ login: boolean }>();
const start = Date.now(), seconds = ref(0);
const timer = setInterval(() => { seconds.value = Math.round((Date.now() - start) / 1000); }, 1000);
onUnmounted(() => clearInterval(timer));
</script>
<style scoped>
.connection { margin:10px 0 0; font-size:13px; line-height:1.6; font-variant-numeric:tabular-nums; }
</style>
