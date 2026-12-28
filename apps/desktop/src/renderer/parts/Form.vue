<template>
  <div class="f"><label v-for="f in fields" :key="f.key"><span>{{ f.label }}<small v-if="f.help">{{ f.help }}</small></span>
    <el-select v-if="f.options" v-model="model[f.key]"><el-option v-for="o in f.options" :key="o.value" :value="o.value" :label="o.label" /></el-select>
    <el-input-number v-else-if="f.type === 'number'" v-model="model[f.key]" :min="1" :max="240" />
    <el-date-picker v-else-if="f.type === 'date'" v-model="model[f.key]" value-format="YYYY-MM-DD" />
    <el-input v-else v-model="model[f.key]" :type="f.type === 'area' ? 'textarea' : 'text'" :rows="f.type === 'area' ? 6 : undefined" :placeholder="f.placeholder" /></label></div>
</template>
<script setup lang="ts">
export interface FormField { key: string; label: string; placeholder?: string; type?: string; help?: string; options?: { value: string; label: string }[] }
defineProps<{ fields: FormField[] }>();
const model = defineModel<any>({ required: true });
</script>
<style scoped>.f { display: grid; gap: 12px; margin-bottom: 12px; } label { display: grid; grid-template-columns: 110px minmax(0, 1fr); align-items: start; gap: 12px; } label > span { padding-top: 5px; } small { display: block; color: var(--sp-text-3); }</style>
