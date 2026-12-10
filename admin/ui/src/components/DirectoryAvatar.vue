<script setup lang="ts">
import { computed, ref, watch } from "vue";
const props = defineProps<{
  name: string | null;
  url: string | null;
  size?: "small" | "large";
}>();
const failed = ref(false);
watch(
  () => props.url,
  () => {
    failed.value = false;
  },
);
const src = computed(() => {
  if (!props.url || failed.value) return null;
  try {
    const url = new URL(props.url);
    if (url.protocol === "https:" && url.hostname === "cdn.discordapp.com")
      return url.href;
  } catch {
    // Unknown images use the initials fallback.
  }
  return null;
});
const initials = computed(() =>
  (props.name?.match(/[\p{L}\p{N}]+/gu) ?? ["?"])
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase(),
);
</script>

<template>
  <span class="directory-avatar" :class="size" aria-hidden="true">
    <img
      v-if="src"
      :src="src"
      alt=""
      referrerpolicy="no-referrer"
      loading="lazy"
      decoding="async"
      @error="failed = true"
    />
    <span v-else>{{ initials }}</span>
  </span>
</template>
