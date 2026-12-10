<script setup lang="ts">
import { ChevronLeft, ChevronRight } from "@lucide/vue";
import { computed } from "vue";
import { formatNumber } from "../lib/formatters.js";

const props = defineProps<{
  page: number;
  total: number;
  pageSize: number;
  loading?: boolean;
}>();
const emit = defineEmits<{ page: [page: number] }>();
const start = computed(() =>
  props.total > 0 ? (props.page - 1) * props.pageSize + 1 : 0,
);
const end = computed(() => Math.min(props.total, props.page * props.pageSize));
</script>

<template>
  <nav class="page-controls" aria-label="Pagination">
    <span role="status"
      >{{ formatNumber(start) }}–{{ formatNumber(end) }} of
      {{ formatNumber(total) }}</span
    >
    <div class="button-row">
      <button
        class="tool-button"
        title="Previous page"
        aria-label="Previous page"
        :disabled="loading || page <= 1"
        type="button"
        @click="emit('page', page - 1)"
      >
        <ChevronLeft :size="17" />
      </button>
      <button
        class="tool-button"
        title="Next page"
        aria-label="Next page"
        :disabled="loading || end >= total"
        type="button"
        @click="emit('page', page + 1)"
      >
        <ChevronRight :size="17" />
      </button>
    </div>
  </nav>
</template>
