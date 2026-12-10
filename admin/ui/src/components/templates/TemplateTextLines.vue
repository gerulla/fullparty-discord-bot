<script setup lang="ts">
import { ArrowDown, ArrowUp, Plus, Trash2 } from "@lucide/vue";
import type { TemplateField, TemplateLine } from "../../../../src/shared/contracts.js";

defineProps<{ fields: TemplateField[]; title?: string }>();
const lines = defineModel<TemplateLine[] | undefined>({ required: true });

function move(index: number, step: -1 | 1): void {
  const entries = lines.value;
  const item = entries?.[index];
  if (!entries || !item || index + step < 0 || index + step >= entries.length) return;
  entries.splice(index, 1);
  entries.splice(index + step, 0, item);
}

function add(): void {
  lines.value = [...(lines.value ?? []), { text: "" }];
}
</script>

<template>
  <details class="template-options">
    <summary>
      {{ title ?? "Additional lines" }} <span class="mono">{{ lines?.length ?? 0 }}</span>
    </summary>
    <div v-for="(line, index) in lines ?? []" :key="index" class="template-item">
      <div class="template-block-title">
        <strong>Line {{ index + 1 }}</strong>
        <div class="button-row">
          <button
            type="button"
            class="tool-button"
            title="Move line up"
            aria-label="Move line up"
            :disabled="index === 0"
            @click="move(index, -1)"
          >
            <ArrowUp :size="15" />
          </button>
          <button
            type="button"
            class="tool-button"
            title="Move line down"
            aria-label="Move line down"
            :disabled="index === (lines?.length ?? 0) - 1"
            @click="move(index, 1)"
          >
            <ArrowDown :size="15" />
          </button>
          <button
            type="button"
            class="tool-button"
            title="Remove line"
            aria-label="Remove line"
            @click="lines?.splice(index, 1)"
          >
            <Trash2 :size="15" />
          </button>
        </div>
      </div>
      <label>Line text<textarea v-model="line.text" rows="2" maxlength="4000" /></label>
      <label v-if="fields.length"
        >Display when
        <select v-model="line.when">
          <option :value="undefined">Always</option>
          <option v-for="field in fields" :key="field.key" :value="field.key">
            {{ field.label }}
          </option>
        </select>
      </label>
      <label class="checkbox-field"
        ><input v-model="line.blankBefore" type="checkbox" /> Blank line before</label
      >
    </div>
    <button
      class="inline-button"
      type="button"
      :disabled="(lines?.length ?? 0) >= 20"
      @click="add"
    >
      <Plus :size="15" /> Add line
    </button>
  </details>
</template>
