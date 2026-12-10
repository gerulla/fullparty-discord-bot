<script setup lang="ts">
import { Plus, Trash2 } from "@lucide/vue";
import type { TemplateField, TemplateLink } from "../../../../src/shared/contracts.js";
import TemplateLinkFields from "./TemplateLinkFields.vue";

defineProps<{ fields: TemplateField[] }>();
const links = defineModel<TemplateLink[]>({ required: true });
</script>

<template>
  <div class="template-links">
    <div v-for="(link, index) in links" :key="index" class="template-item">
      <TemplateLinkFields
        :model-value="link"
        :fields="fields"
        @update:model-value="(value) => (links[index] = value)"
      />
      <button
        class="tool-button"
        type="button"
        aria-label="Remove link"
        title="Remove link"
        @click="links.splice(index, 1)"
      >
        <Trash2 :size="16" />
      </button>
    </div>
    <button
      class="inline-button"
      type="button"
      :disabled="links.length >= 5"
      @click="links.push({ label: '', url: '' })"
    >
      <Plus :size="15" /> Add link
    </button>
  </div>
</template>
