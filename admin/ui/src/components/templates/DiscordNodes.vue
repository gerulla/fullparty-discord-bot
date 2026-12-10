<script setup lang="ts">
import { ExternalLink, Image as ImageIcon } from "@lucide/vue";
import DiscordCopy from "./DiscordCopy.vue";
import { accent, object, objects, string } from "./previewData.js";

defineProps<{ nodes: Record<string, unknown>[] }>();
</script>

<template>
  <template v-for="(node, index) in nodes" :key="index">
    <section
      v-if="node.type === 17"
      class="discord-card"
      :style="{ borderLeftColor: accent(node.accent_color) }"
    >
      <DiscordNodes :nodes="objects(node.components)" />
    </section>
    <DiscordCopy v-else-if="node.type === 10" :text="string(node.content)" />
    <hr
      v-else-if="node.type === 14"
      class="discord-rule"
      :class="{ 'discord-space': node.divider === false }"
    />
    <div v-else-if="node.type === 1" class="discord-links">
      <span
        v-for="(link, linkIndex) in objects(node.components)"
        :key="linkIndex"
        class="discord-button"
      >
        <span v-if="object(link.emoji).name" aria-hidden="true">{{
          string(object(link.emoji).name)
        }}</span>
        {{ string(link.label) || "Open link" }}
        <ExternalLink :size="13" aria-hidden="true" />
      </span>
    </div>
    <div v-else-if="node.type === 9" class="discord-section">
      <DiscordNodes :nodes="objects(node.components)" />
      <span
        v-if="object(node.accessory).type === 11"
        class="discord-image thumb"
        role="img"
        :aria-label="string(object(node.accessory).description) || 'Thumbnail'"
        ><ImageIcon :size="19"
      /></span>
      <span v-else-if="object(node.accessory).type === 2" class="discord-button"
        >{{ string(object(node.accessory).label) }} <ExternalLink :size="13"
      /></span>
    </div>
    <div v-else-if="node.type === 12" class="discord-gallery">
      <span
        v-for="(item, itemIndex) in objects(node.items)"
        :key="itemIndex"
        class="discord-image"
        role="img"
        :aria-label="string(item.description) || 'Message image'"
      >
        <ImageIcon :size="20" />{{ string(item.description) || "Image" }}
      </span>
    </div>
  </template>
</template>
