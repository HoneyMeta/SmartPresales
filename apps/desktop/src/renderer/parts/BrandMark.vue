<template><img :src="mark" :width="size" :height="size" alt="蜂元售前智能体" class="mark" draggable="false" /></template>
<script setup lang="ts">
import mark from '../../../build/icon.svg';
withDefaults(defineProps<{ size?: number }>(), { size: 30 });
</script>
<style scoped>.mark { display: block; flex: none; }</style>
