<script setup lang="ts">
import type { TemplateField, TemplateLink } from "../../../../src/shared/contracts.js";
defineProps<{ fields: TemplateField[] }>();
const link = defineModel<TemplateLink>({ required: true });
</script>

<template>
  <label>Button label<input v-model="link.label" maxlength="240" /></label>
  <label
    >{{ fields.length ? "URL or URL variable" : "URL"
    }}<input v-model="link.url" maxlength="2048"
  /></label>
  <label
    >Emoji<input
      :value="link.emoji ?? ''"
      maxlength="32"
      @input="link.emoji = ($event.target as HTMLInputElement).value || undefined"
  /></label>
  <label v-if="fields.length"
    >Display when
    <select v-model="link.when">
      <option :value="undefined">Always</option>
      <option v-for="field in fields" :key="field.key" :value="field.key">
        {{ field.label }}
      </option>
    </select>
  </label>
</template>
