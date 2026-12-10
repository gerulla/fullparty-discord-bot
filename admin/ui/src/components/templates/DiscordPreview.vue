<script setup lang="ts">
import { Image as ImageIcon, Layers3 } from "@lucide/vue";
import { computed } from "vue";
import DiscordCopy from "./DiscordCopy.vue";
import DiscordNodes from "./DiscordNodes.vue";
import { accent, object, objects, string } from "./previewData.js";

const props = defineProps<{ message: Record<string, unknown> }>();
const embeds = computed(() => objects(props.message.embeds));
</script>

<template>
  <article class="discord-preview" aria-label="Discord message preview">
    <header class="discord-preview-heading">
      <span class="discord-avatar"><Layers3 :size="16" /></span><strong>FullParty</strong
      ><small>APP</small>
    </header>
    <DiscordCopy v-if="message.content" :text="string(message.content)" />
    <section
      v-for="(embed, index) in embeds"
      :key="index"
      class="discord-card"
      :style="{ borderLeftColor: accent(embed.color) }"
    >
      <div class="discord-section">
        <div>
          <strong v-if="object(embed.author).name">{{
            string(object(embed.author).name)
          }}</strong>
          <h3 v-if="embed.title">{{ string(embed.title) }}</h3>
          <DiscordCopy v-if="embed.description" :text="string(embed.description)" />
        </div>
        <span
          v-if="embed.thumbnail"
          class="discord-image thumb"
          role="img"
          aria-label="Embed thumbnail"
          ><ImageIcon :size="19"
        /></span>
      </div>
      <dl v-if="embed.fields" class="discord-fields">
        <div
          v-for="(field, fieldIndex) in objects(embed.fields)"
          :key="fieldIndex"
          :class="{ 'discord-field-inline': field.inline === true }"
        >
          <dt>{{ string(field.name) }}</dt>
          <dd><DiscordCopy :text="string(field.value)" /></dd>
        </div>
      </dl>
      <span v-if="embed.image" class="discord-image" role="img" aria-label="Embed image"
        ><ImageIcon :size="20" /> Image</span
      >
      <small v-if="object(embed.footer).text">{{
        string(object(embed.footer).text)
      }}</small>
    </section>
    <DiscordNodes :nodes="objects(message.components)" />
  </article>
</template>
