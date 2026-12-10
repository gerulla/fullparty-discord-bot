<script setup lang="ts">
import { Plus, Trash2 } from "@lucide/vue";
import { ref } from "vue";
import type { MessageTemplate, TemplateBlock } from "../../../src/shared/contracts.js";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { accent } from "./templates/previewData.js";
import TemplateBlockEditor from "./templates/TemplateBlockEditor.vue";
import TemplateLinks from "./templates/TemplateLinks.vue";
import { blockKinds, move, newBlock } from "./templates/templateBlocks.js";

const {
  announcementComponents: components,
  announcementClassic: classic,
  announcementMode: mode,
} = useDashboardContext();
const block = ref<TemplateBlock["type"]>("text");
const options = blockKinds.filter(
  ({ value }) => value !== "controls" && value !== "list",
);
type Classic = Extract<MessageTemplate, { mode: "classic" }>;

function addEmbed(): void {
  classic.value.embed = {
    title: "",
    description: "",
    color: 0x6240b6,
    footer: "",
    image: "",
    thumbnail: "",
    url: "",
    fields: [],
  } satisfies NonNullable<Classic["embed"]>;
}

function changeColor(event: Event): void {
  if (classic.value.embed && event.target instanceof HTMLInputElement)
    classic.value.embed.color = Number.parseInt(event.target.value.slice(1), 16);
}
</script>

<template>
  <div v-if="mode === 'components'" class="announcement-layout">
    <TemplateBlockEditor
      v-for="(node, index) in components.blocks"
      :key="index"
      :model-value="node"
      :fields="[]"
      :first="index === 0"
      :last="index === components.blocks.length - 1"
      @update:model-value="components.blocks[index] = $event"
      @up="move(components.blocks, index, -1)"
      @down="move(components.blocks, index, 1)"
      @remove="components.blocks.splice(index, 1)"
    />
    <div class="inline-form template-add-control">
      <label
        >Block type
        <select v-model="block">
          <option v-for="option in options" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <button
        class="inline-button"
        type="button"
        :disabled="components.blocks.length >= 30"
        @click="components.blocks.push(newBlock(block))"
      >
        <Plus :size="16" /> Add block
      </button>
    </div>
  </div>
  <div v-else class="announcement-layout">
    <label
      >Message text<textarea v-model="classic.content" rows="3" maxlength="2000" />
    </label>
    <section v-if="classic.embed" class="template-block">
      <header class="template-block-title">
        <strong>Embed</strong>
        <button
          class="tool-button"
          type="button"
          title="Remove embed"
          aria-label="Remove embed"
          @click="delete classic.embed"
        >
          <Trash2 :size="15" />
        </button>
      </header>
      <label>Title<input v-model="classic.embed.title" maxlength="256" /></label>
      <label
        >Description<textarea
          v-model="classic.embed.description"
          rows="4"
          maxlength="4000"
        />
      </label>
      <label
        >Title URL<input v-model="classic.embed.url" type="url" maxlength="2048"
      /></label>
      <label class="color-field"
        >Accent color<input
          type="color"
          :value="accent(classic.embed.color) ?? '#6240b6'"
          @input="changeColor"
      /></label>
      <label
        >Thumbnail URL<input
          v-model="classic.embed.thumbnail"
          type="url"
          maxlength="2048"
      /></label>
      <label
        >Image URL<input v-model="classic.embed.image" type="url" maxlength="2048"
      /></label>
      <label>Footer<input v-model="classic.embed.footer" maxlength="2048" /></label>
      <div
        v-for="(field, index) in classic.embed.fields"
        :key="index"
        class="template-nested"
      >
        <label>Field name<input v-model="field.label" maxlength="256" /></label>
        <label
          >Field value<textarea v-model="field.value" rows="2" maxlength="1024" />
        </label>
        <div class="button-row">
          <label class="checkbox-field"
            ><input v-model="field.inline" type="checkbox" /> Show inline</label
          >
          <button
            class="tool-button"
            type="button"
            title="Remove field"
            aria-label="Remove field"
            @click="classic.embed.fields.splice(index, 1)"
          >
            <Trash2 :size="15" />
          </button>
        </div>
      </div>
      <button
        class="inline-button"
        type="button"
        :disabled="classic.embed.fields.length >= 25"
        @click="classic.embed.fields.push({ label: '', value: '', inline: false })"
      >
        <Plus :size="16" /> Add field
      </button>
    </section>
    <button v-else class="inline-button" type="button" @click="addEmbed">
      <Plus :size="16" /> Add embed
    </button>
    <TemplateLinks v-model="classic.links" :fields="[]" />
  </div>
</template>

<style scoped>
.announcement-layout {
  display: grid;
  gap: 12px;
  min-width: 0;
  justify-items: start;
}
.announcement-layout > :is(label, section, div) {
  width: 100%;
}
.announcement-layout label:not(.checkbox-field, .color-field) {
  display: grid;
  gap: 6px;
}
</style>
