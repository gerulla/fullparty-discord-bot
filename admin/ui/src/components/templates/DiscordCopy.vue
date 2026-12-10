<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ text: string }>();
const lines = computed(() =>
  props.text.split("\n").map((line) => {
    const marker = /^(###? |# |-# |> )/u.exec(line)?.[0];
    const body = marker ? line.slice(marker.length) : line;
    return {
      marker,
      parts: body
        .split(/(\*\*[^*]+\*\*|<t:\d+:[tTdDfFR]>|\x60[^\x60]+\x60)/u)
        .filter(Boolean)
        .map((part) => {
          if (part.startsWith("**") && part.endsWith("**"))
            return { mode: "bold", value: part.slice(2, -2) };
          const time = /^<t:(\d+):[tTdDfFR]>$/u.exec(part);
          if (time) {
            const date = new Date(Number(time[1]) * 1000);
            if (Number.isFinite(date.getTime()))
              return {
                mode: "time",
                value: date.toLocaleString([], {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              };
          }
          if (part.length > 1 && part.startsWith("\x60") && part.endsWith("\x60"))
            return { mode: "code", value: part.slice(1, -1) };
          return { mode: "plain", value: part };
        }),
    };
  }),
);
</script>

<template>
  <div class="discord-copy">
    <p
      v-for="(line, index) in lines"
      :key="index"
      :class="{
        'discord-heading': line.marker?.startsWith('#'),
        'discord-small': line.marker === '-# ',
        'discord-quote': line.marker === '> ',
      }"
    >
      <template v-for="(part, partIndex) in line.parts" :key="partIndex">
        <strong v-if="part.mode === 'bold'">{{ part.value }}</strong>
        <span v-else-if="part.mode === 'time'" class="discord-timestamp">{{
          part.value
        }}</span>
        <code v-else-if="part.mode === 'code'">{{ part.value }}</code>
        <template v-else>{{ part.value }}</template>
      </template>
    </p>
  </div>
</template>
