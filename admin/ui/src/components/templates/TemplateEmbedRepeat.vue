<script setup lang="ts">
import { Plus, Trash2 } from "@lucide/vue";
import { computed } from "vue";
import type { MessageTemplate, TemplateField } from "../../../../src/shared/contracts.js";

type Embed = NonNullable<Extract<MessageTemplate, { mode: "classic" }>["embed"]>;
const props = defineProps<{ fields: TemplateField[] }>();
const repeat = defineModel<Embed["repeatedFields"]>({ required: true });
const lists = computed(() => props.fields.filter((field) => field.kind === "list"));
const inlineFields = computed(
  () =>
    lists.value
      .find((field) => field.key === repeat.value?.field)
      ?.items?.filter((item) => item.kind === "boolean") ?? [],
);

function chooseList(event: Event): void {
  if (!repeat.value || !(event.target instanceof HTMLSelectElement)) return;
  repeat.value.field = event.target.value;
  delete repeat.value.inlineFrom;
}
</script>

<template>
  <div v-if="repeat" class="template-item">
    <div class="template-block-title">
      <strong>Repeated fields</strong>
      <button
        class="tool-button"
        type="button"
        aria-label="Remove repeated fields"
        title="Remove repeated fields"
        @click="repeat = undefined"
      >
        <Trash2 :size="15" />
      </button>
    </div>
    <label
      >Field list<select :value="repeat.field" @change="chooseList">
        <option value="" disabled>Choose a list field</option>
        <option v-for="field in lists" :key="field.key" :value="field.key">
          {{ field.label }}
        </option>
      </select></label
    >
    <label>Label format<input v-model="repeat.label" maxlength="256" /></label>
    <label
      >Value format<textarea v-model="repeat.value" rows="2" maxlength="1024" />
    </label>
    <label
      >Inline when<select v-model="repeat.inlineFrom">
        <option :value="undefined">Never</option>
        <option v-for="field in inlineFields" :key="field.key" :value="field.key">
          {{ field.label }}
        </option>
      </select></label
    >
  </div>
  <button
    v-else-if="lists.length"
    class="inline-button"
    type="button"
    @click="repeat = { field: '', label: '', value: '' }"
  >
    <Plus :size="15" /> Add repeated fields
  </button>
</template>
