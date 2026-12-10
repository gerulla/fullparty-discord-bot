<script setup lang="ts">
import { ArrowDown, ArrowUp, Plus, Trash2 } from "@lucide/vue";
import { computed, ref } from "vue";
import type { TemplateBlock, TemplateField } from "../../../../src/shared/contracts.js";
import { accent } from "./previewData.js";
import { blockKinds, leafKinds, move, newLeaf, type LeafKind } from "./templateBlocks.js";
import TemplateLinks from "./TemplateLinks.vue";
import TemplateLinkFields from "./TemplateLinkFields.vue";
import TemplateTextLines from "./TemplateTextLines.vue";

const props = defineProps<{ fields: TemplateField[]; first: boolean; last: boolean }>();
const emit = defineEmits<{ up: []; down: []; remove: [] }>();
const block = defineModel<TemplateBlock>({ required: true });
const kind = ref<LeafKind>("text");
const title = computed(
  () => blockKinds.find((entry) => entry.value === block.value.type)?.label ?? "Block",
);
const lists = computed(() => props.fields.filter((field) => field.kind === "list"));
const childKinds = computed(() =>
  leafKinds.filter(({ value }) => value !== "list" || lists.value.length),
);
const setChild = (index: number, value: TemplateBlock) => {
  if (block.value.type === "card" && value.type !== "card" && value.type !== "controls")
    block.value.blocks[index] = value;
};

function conditionLabel(field: TemplateField): string {
  return field.kind === "boolean"
    ? `${field.label} is true`
    : `${field.label} is present`;
}

function setColor(event: Event): void {
  if (block.value.type === "card" && event.target instanceof HTMLInputElement)
    block.value.color = Number.parseInt(event.target.value.slice(1), 16);
}

function chooseAccessory(event: Event): void {
  if (block.value.type !== "section" || !(event.target instanceof HTMLSelectElement))
    return;
  if (event.target.value === "button") {
    block.value.thumbnail = "";
    block.value.button = { label: "", url: "" };
  } else delete block.value.button;
}

function chooseListLayout(event: Event): void {
  if (block.value.type !== "list" || !(event.target instanceof HTMLSelectElement)) return;
  if (event.target.value === "sections")
    block.value.sections = { thumbnail: "", between: "space" };
  else delete block.value.sections;
}

function chooseRepeater(event: Event): void {
  if (block.value.type !== "card" || !(event.target instanceof HTMLSelectElement)) return;
  const field = event.target.value;
  if (field) block.value.repeat = { field, limit: block.value.repeat?.limit ?? 12 };
  else delete block.value.repeat;
}
</script>

<template>
  <section class="template-block">
    <header class="template-block-title">
      <strong>{{ title }}</strong>
      <div class="button-row">
        <button
          class="tool-button"
          type="button"
          title="Move up"
          aria-label="Move block up"
          :disabled="first"
          @click="emit('up')"
        >
          <ArrowUp :size="15" />
        </button>
        <button
          class="tool-button"
          type="button"
          title="Move down"
          aria-label="Move block down"
          :disabled="last"
          @click="emit('down')"
        >
          <ArrowDown :size="15" />
        </button>
        <button
          class="tool-button"
          type="button"
          title="Remove block"
          aria-label="Remove block"
          @click="emit('remove')"
        >
          <Trash2 :size="15" />
        </button>
      </div>
    </header>
    <label v-if="fields.length && block.type !== 'controls'" class="template-condition"
      >Display when
      <select v-model="block.when">
        <option :value="undefined">Always</option>
        <option v-for="field in fields" :key="field.key" :value="field.key">
          {{ conditionLabel(field) }}
        </option>
      </select>
    </label>
    <template v-if="block.type === 'text' || block.type === 'section'">
      <label
        >Message text<textarea v-model="block.text" rows="3" maxlength="4000" />
      </label>
      <TemplateTextLines v-model="block.lines" :fields="fields" />
    </template>
    <template v-if="block.type === 'section'">
      <label
        >Accessory
        <select :value="block.button ? 'button' : 'thumbnail'" @change="chooseAccessory">
          <option value="thumbnail">Optional thumbnail</option>
          <option value="button">Link button</option>
        </select>
      </label>
      <TemplateLinkFields v-if="block.button" v-model="block.button" :fields="fields" />
      <template v-else>
        <label>Thumbnail URL<input v-model="block.thumbnail" maxlength="2048" /></label>
        <label>Alt text<input v-model="block.alt" maxlength="1024" /></label>
      </template>
    </template>
    <template v-else-if="block.type === 'image'">
      <label>Image URL<input v-model="block.url" maxlength="2048" /></label>
      <label>Alt text<input v-model="block.alt" maxlength="1024" /></label>
    </template>
    <TemplateLinks
      v-else-if="block.type === 'links' || block.type === 'controls'"
      v-model="block.links"
      :fields="fields"
    />
    <template v-else-if="block.type === 'separator'">
      <label class="checkbox-field"
        ><input v-model="block.large" type="checkbox" /> Wide spacing</label
      >
      <label class="checkbox-field"
        ><input
          :checked="block.divider !== false"
          type="checkbox"
          @change="block.divider = ($event.target as HTMLInputElement).checked"
        />
        Visible line</label
      >
    </template>
    <template v-else-if="block.type === 'list'">
      <label
        >List<select v-model="block.field">
          <option value="" disabled>Choose a list field</option>
          <option v-for="field in lists" :key="field.key" :value="field.key">
            {{ field.label }}
          </option>
        </select></label
      >
      <label>Line format<textarea v-model="block.line" rows="2" maxlength="800" /></label>
      <label
        >Maximum entries<input
          v-model.number="block.limit"
          type="number"
          min="1"
          max="12"
      /></label>
      <label
        >Display
        <select :value="block.sections ? 'sections' : 'lines'" @change="chooseListLayout">
          <option value="lines">Lines in one text block</option>
          <option value="sections">Separate sections</option>
        </select>
      </label>
      <template v-if="block.sections">
        <label
          >Row thumbnail<input v-model="block.sections.thumbnail" maxlength="2048"
        /></label>
        <label
          >Between rows
          <select v-model="block.sections.between">
            <option value="none">None</option>
            <option value="space">Space</option>
            <option value="divider">Divider</option>
          </select>
        </label>
      </template>
    </template>
    <template v-else-if="block.type === 'card'">
      <label class="color-field"
        >Accent color
        <input type="color" :value="accent(block.color) ?? '#734dc7'" @input="setColor"
      /></label>
      <label v-if="fields.some((field) => field.kind === 'number')"
        >Accent from payload
        <select v-model="block.colorFrom">
          <option :value="undefined">Use selected color</option>
          <option
            v-for="field in fields.filter((entry) => entry.kind === 'number')"
            :key="field.key"
            :value="field.key"
          >
            {{ field.label }}
          </option>
        </select>
      </label>
      <label v-if="lists.length"
        >Repeat container for
        <select :value="block.repeat?.field ?? ''" @change="chooseRepeater">
          <option value="">No repetition</option>
          <option v-for="field in lists" :key="field.key" :value="field.key">
            {{ field.label }}
          </option>
        </select>
      </label>
      <label v-if="block.repeat"
        >Maximum containers<input
          v-model.number="block.repeat.limit"
          type="number"
          min="1"
          max="25"
      /></label>
      <div class="template-nested">
        <TemplateBlockEditor
          v-for="(child, index) in block.blocks"
          :key="index"
          :model-value="child"
          :fields="fields"
          :first="index === 0"
          :last="index === block.blocks.length - 1"
          @update:model-value="(value: TemplateBlock) => setChild(index, value)"
          @up="block.type === 'card' && move(block.blocks, index, -1)"
          @down="block.type === 'card' && move(block.blocks, index, 1)"
          @remove="block.type === 'card' && block.blocks.splice(index, 1)"
        />
      </div>
      <div class="inline-form template-add-control">
        <label
          >Child block
          <select v-model="kind">
            <option
              v-for="option in childKinds"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select></label
        >
        <button
          class="inline-button"
          type="button"
          :disabled="block.blocks.length >= 20"
          @click="block.blocks.push(newLeaf(kind))"
        >
          <Plus :size="16" /> Add inside
        </button>
      </div>
    </template>
  </section>
</template>
