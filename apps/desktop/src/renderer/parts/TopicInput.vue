<template>
  <!-- A plain field that offers the topics already in use. What is typed counts at once, without choosing it from a list first. -->
  <el-autocomplete v-model="topic" :fetch-suggestions="known" :maxlength="30" clearable placeholder="比如：仓库" class="topic" />
</template>
<script setup lang="ts">
const props = defineProps<{ topics: string[] }>(), topic = defineModel<string>({ required: true });
const known = (typed: string) => { const t = typed.trim().toLowerCase(); return props.topics.filter((x) => x !== typed.trim() && x.toLowerCase().includes(t)).map((value) => ({ value })); };
</script>
<style scoped>
.topic { width: 100%; }
</style>
