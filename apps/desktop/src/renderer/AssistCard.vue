<template>
  <!-- One question of the customer and what may be said to it. Used by the floating bar (dark) and by the meeting page. Never takes the focus. -->
  <div class="ac selectable" :class="{ dark }">
    <div class="q">
      <span class="grow" :title="c.quote || c.question">{{ c.question }}</span>
      <template v-if="cards.length > 1">
        <button :disabled="at <= 0" title="上一条" aria-label="上一条建议" @click="act('show', cards[at - 1]!.id)">‹</button><small class="num">{{ at + 1 }}/{{ cards.length }}</small>
        <button :disabled="at >= cards.length - 1" title="下一条" aria-label="下一条建议" @click="act('show', cards[at + 1]!.id)">›</button>
      </template>
    </div>
    <button v-if="next" class="new" @click="act('show', next.id)"><b>新问题</b><span>{{ next.question }}</span></button>
    <div class="body" aria-live="polite">
      <p v-if="c.lead && c.state !== 'done'" class="lead"><i>可以先说</i>{{ c.lead }}</p>
      <p v-if="c.text" class="text" :class="{ writing: c.state === 'writing' }">{{ c.text }}</p>
      <p v-else-if="c.state === 'searching'" class="wait">{{ c.lead ? '正在写完整的回答…' : '正在查资料…' }}</p>
      <p v-if="c.note" class="note">{{ c.note }}</p>
    </div>
    <div v-if="more && c.state === 'done'" class="why">
      <p v-if="c.quote && c.quote !== c.question">客户原话　{{ c.quote }}</p>
      <p>依据　{{ c.sources.length ? c.sources.join(' / ') : c.code?.hits.length ? '没有对应资料，按下面的程序说明' : '没有找到对应资料，请核实后再说' }}</p>
      <p v-if="c.code">{{ codeNote(c.code) }}</p>
      <p v-for="h in c.code?.hits" :key="h.at" class="code">{{ h.t }}<small>{{ codePlace(h) }}</small></p>
      <p v-if="c.lead">相近的标准答案　{{ c.lead }}</p>
      <p v-if="c.page">参考页面　{{ c.page }}</p>
    </div>
    <div class="acts">
      <span v-if="c.state === 'done'" class="tag" :class="c.basis">{{ basisName(c) }}{{ groundsOf(c) }}</span>
      <button v-if="c.state === 'offer'" class="go" @click="act('again', c.id)">回答</button>
      <button v-else-if="c.state !== 'done'" @click="act('stop', c.id)">停止回答</button>
      <button v-if="c.state === 'done'" @click="more = !more">{{ more ? '收起依据' : '看依据' }}</button>
      <button v-if="c.state === 'done'" :disabled="busy" @click="act('again', c.id)">重新回答</button>
      <span class="grow" />
      <button :aria-pressed="pinned" :class="{ on: pinned }" :title="pinned ? '取消固定后，新的建议会显示在这里' : '固定后，新的建议不会把它换掉'" @click="act('pin', c.id)">{{ pinned ? '已固定' : '固定' }}</button>
      <button title="这个问题不用回答，十分钟内不再提示" @click="act('ignore', c.id)">不用管</button>
      <button title="先收起来，有新建议时再打开" @click="act('close', c.id)">收起</button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { basisName, codeNote, codePlace, groundsOf, type Card, type CardAction } from '../shared/meeting.ts';
const props = defineProps<{ cards: Card[]; shown: string; pinned: boolean; fresh: string; busy: boolean; dark?: boolean }>();
const emit = defineEmits<{ act: [action: CardAction, card: string] }>();
const at = computed(() => Math.max(0, props.cards.findIndex((x) => x.id === props.shown))), c = computed(() => props.cards[at.value]!);
const next = computed(() => props.cards.find((x) => x.id === props.fresh));
const more = ref(false);
watch(() => props.shown, () => { more.value = false; });
const act = (action: CardAction, id: string) => emit('act', action, id);
</script>
<style scoped>
.ac { --line: var(--sp-hairline); --soft: var(--sp-text-3); --chip: #e7efe9; --chip-ink: #2c5b45; margin-top: 14px; padding: 13px 15px 10px; border-radius: 10px; background: #f6f5ee; color: #2f372f; overflow-wrap: anywhere; }
.dark { --line: #ffffff26; --soft: #a9c4c5; --chip: #ffffff1c; --chip-ink: #d4ffef; margin-top: 9px; padding: 9px 0 0; border-radius: 0; border-top: 1px solid var(--line); background: none; color: #f4fbfa; }
.q { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: #875315; } .dark .q { color: #ffd9a8; }
.q button { min-width: 22px; height: 22px; border-radius: 5px; font-size: 16px; line-height: 1; color: inherit; } .q button:disabled { opacity: .3; } .q small { font-weight: 400; font-size: 11.5px; color: var(--soft); margin: 0; }
.new { display: flex; gap: 8px; width: 100%; margin-top: 6px; padding: 5px 9px; border-radius: 6px; text-align: left; font-size: 13px; background: #ffcb80; color: #263533; } .new b { flex: none; } .new span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.grow { flex: 1; min-width: 0; }
.body { max-height: 210px; overflow: auto; margin-top: 5px; }
.body p { white-space: pre-wrap; line-height: 1.7; font-size: 15.5px; }
.lead { color: var(--soft); margin-bottom: 4px; } .lead i { font-style: normal; font-size: 11.5px; padding: 1px 6px; margin-right: 7px; border-radius: 4px; background: var(--chip); color: var(--chip-ink); }
.writing::after { content: '▍'; opacity: .5; } .body .wait, .body .note { font-size: 13px; color: var(--soft); }
.why { margin-top: 7px; padding-top: 7px; border-top: 1px dashed var(--line); max-height: 110px; overflow: auto; } .why p { font-size: 12.5px; line-height: 1.6; color: var(--soft); } .why .code { padding-left: 10px; } .why small { margin-left: 6px; font-size: 11.5px; opacity: .8; }
.acts { display: flex; align-items: center; gap: 4px; margin-top: 7px; font-size: 12.5px; }
.acts button { height: 26px; padding: 0 8px; border-radius: 6px; color: var(--soft); white-space: nowrap; } .acts button:hover:not(:disabled) { background: var(--chip); color: var(--chip-ink); } .acts button:disabled { opacity: .4; }
.acts .on { background: var(--chip); color: var(--chip-ink); font-weight: 600; } .acts .go { background: #ffcb80; color: #263533; font-weight: 650; padding: 0 14px; }
.tag { padding: 2px 7px; border-radius: 4px; font-size: 11.5px; background: var(--chip); color: var(--chip-ink); white-space: nowrap; } .tag.model { background: none; border: 1px solid var(--line); color: var(--soft); }
@media (prefers-reduced-motion: no-preference) { .writing::after { animation: blink 1s steps(2) infinite; } @keyframes blink { 50% { opacity: 0; } } }
</style>
