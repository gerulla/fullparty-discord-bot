<script setup lang="ts">
import { Plus, Trash2 } from "@lucide/vue";
import { computed } from "vue";
import type { MessageTemplate, TemplateField } from "../../../../src/shared/contracts.js";

type Classic = Extract<MessageTemplate, { mode: "classic" }>;
const props = defineProps<{ fields: TemplateField[] }>();
const repeat = defineModel<Classic["repeatedContent"]>({ required: true });
const lists = computed(() => props.fields.filter((field) => field.kind === "list"));
</script>

<template>
  <div v-if="repeat" class="template-item">
    <div class="template-block-title">
      <strong>Repeated message text</strong>
      <button
        class="tool-button"
        type="button"
        aria-label="Remove repeated message text"
        title="Remove repeated message text"
        @click="repeat = undefined"
      >
        <Trash2 :size="15" />
      </button>
    </div>
    <label
      >Row list<select v-model="repeat.field">
        <option value="" disabled>Choose a list field</option>
        <option v-for="field in lists" :key="field.key" :value="field.key">
          {{ field.label }}
        </option>
      </select></label
    >
    <label>Row text<textarea v-model="repeat.text" rows="3" maxlength="4000" /></label>
    <label
      >Maximum rows<input v-model.number="repeat.limit" type="number" min="1" max="25"
    /></label>
  </div>
  <button
    v-else-if="lists.length"
    class="inline-button"
    type="button"
    @click="repeat = { field: '', text: '', limit: 12 }"
  >
    <Plus :size="15" /> Add repeated text
  </button>
</template>
